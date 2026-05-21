import {
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  forwardRef,
  type DragEvent,
} from "react";
import { useImageProcessing } from "@/hooks/useImageProcessing";
import { listenImageProcessingStage, listenImagePreview } from "@/lib/events";
import { generatePreview, triggerGC } from "@/lib/wails";
import type {
  ImageFileInfo,
  PreviewEvent,
  ProcessingOptions,
  ProcessingStageEvent,
} from "@/types";

type ResizeMode = "none" | "1080p" | "720p" | "custom";
type CompressionType = "none" | "preset" | "quality";
type ConvertFormat = "none" | "png" | "jpg";
type FileStatus = "idle" | "processing" | "done" | "error" | "skipped";

export type ImageProcessorHandle = {
  appendSelectedPaths: (paths: string[]) => Promise<void>;
};

type ImageProcessorProps = {
  outputDir: string;
  concurrency: number;
  stripExif: boolean;
};

type SelectedImage = ImageFileInfo & {
  status: FileStatus;
  outputSize?: number;
  outputPath?: string;
  errorMessage?: string;
  durationMs?: number;
  processingMessage?: string;
  processingStage?: ProcessingStageEvent["stage"];
  processingElapsedMs?: number;
};

type FileWithPath = File & {
  path?: string;
};

const SUPPORTED_EXTENSIONS = new Set([
  "jpg",
  "jpeg",
  "png",
  "webp",
  "gif",
  "bmp",
  "tiff",
  "avif",
]);

function stageLabel(stage?: ProcessingStageEvent["stage"]) {
  switch (stage) {
    case "preparing":
      return "准备中";
    case "loading":
      return "读取中";
    case "transforming":
      return "压缩中";
    case "saving":
      return "保存中";
    case "encoding":
      return "编码中";
    case "optimizing":
      return "优化中";
    case "writing":
      return "保存中";
    case "done":
      return "已完成";
    default:
      return "处理中";
  }
}

function stageProgress(stage?: ProcessingStageEvent["stage"]) {
  switch (stage) {
    case "preparing":
      return 5;
    case "loading":
      return 12;
    case "transforming":
      return 25;
    case "saving":
      return 35;
    case "encoding":
      return 48;
    case "optimizing":
      return 62;
    case "writing":
      return 80;
    case "done":
      return 100;
    default:
      return 3;
  }
}

function formatBytes(value?: number) {
  if (!value || value <= 0) {
    return "0 B";
  }

  const units = ["B", "KB", "MB", "GB"];
  let current = value;
  let index = 0;

  while (current >= 1000 && index < units.length - 1) {
    current /= 1000;
    index += 1;
  }

  const decimals = index === 0 ? 0 : 1;
  return `${current.toFixed(decimals)} ${units[index]}`;
}

function getCommonExtension(paths: string[]) {
  if (paths.length === 0) {
    return "";
  }

  const extensions = new Set(
    paths
      .map((path) => path.split(".").pop()?.toLowerCase() || "")
      .filter(Boolean),
  );

  return extensions.size === 1 ? [...extensions][0] : "";
}


export function isSupportedImagePath(path: string) {
  const extension = path.split(".").pop()?.toLowerCase() || "";
  return SUPPORTED_EXTENSIONS.has(extension);
}

function mergeImageInfo(current: SelectedImage[], incoming: ImageFileInfo[]) {
  const known = new Map(current.map((item) => [item.path, item]));
  const merged = [...current];

  for (const item of incoming) {
    if (known.has(item.path)) {
      continue;
    }

    merged.push({
      ...item,
      status: "idle",
    });
  }

  return merged;
}

export function extractPathsFromDrop(event: DragEvent<HTMLDivElement>) {
  const files = Array.from(event.dataTransfer.files) as FileWithPath[];
  return files
    .map((file) => file.path ?? "")
    .filter((path) => path && isSupportedImagePath(path));
}

export const ImageProcessor = forwardRef<
  ImageProcessorHandle,
  ImageProcessorProps
>(function ImageProcessor({ outputDir, concurrency, stripExif }, ref) {
  const [images, setImages] = useState<SelectedImage[]>([]);
  const [localError, setLocalError] = useState<string | null>(null);
  const [convertFormat, setConvertFormat] = useState<ConvertFormat>("none");
  const [resizeMode, setResizeMode] = useState<ResizeMode>("none");
  const [resizeWidth, setResizeWidth] = useState<string>("");
  const [resizeHeight, setResizeHeight] = useState<string>("");
  const [compressionType, setCompressionType] =
    useState<CompressionType>("none");
  const [compressionQuality, setCompressionQuality] = useState<number>(100);
  const [isProcessing, setIsProcessing] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const pausedRef = useRef(false);
  const abortRef = useRef(false);

  const { error, inspectImages, processImage } = useImageProcessing();

  const inputPaths = images.map((item) => item.path);
  const commonExtension = getCommonExtension(inputPaths);
  const effectiveOutputFormat =
    convertFormat === "none" ? commonExtension : convertFormat;
  const compressionFormat =
    effectiveOutputFormat === "png"
      ? "png"
      : effectiveOutputFormat === "jpg" || effectiveOutputFormat === "jpeg"
        ? "jpg"
        : null;
  const displayError = localError || error;
  const completedCount = images.filter(
    (item) => item.status === "done" || item.status === "error",
  ).length;
  const allDone =
    images.length > 0 &&
    images.every(
      (item) =>
        item.status === "done" ||
        item.status === "error" ||
        item.status === "skipped",
    );

  useEffect(() => {
    if (compressionFormat === "jpg") {
      if (compressionType !== "quality") {
        setCompressionType("quality");
        setCompressionQuality(100);
      }
    } else if (compressionType !== "none") {
      setCompressionType("none");
    }
  }, [compressionFormat, compressionType]);

  useEffect(() => {
    return listenImageProcessingStage((payload) => {
      setImages((current) =>
        current.map((item) =>
          item.path === payload.inputPath
            ? {
                ...item,
                processingStage: payload.stage,
                processingElapsedMs: payload.elapsedMs,
                status: payload.stage === "done" ? "done" : "processing",
              }
            : item,
        ),
      );
    });
  }, []);

  const previewRequested = useRef<Set<string>>(new Set());
  const previewInFlight = useRef<Set<string>>(new Set());
  const MAX_PREVIEW_CONCURRENT = 2;

  useEffect(() => {
    return listenImagePreview((payload: PreviewEvent) => {
      previewInFlight.current.delete(payload.inputPath);
      setImages((current) =>
        current.map((item) =>
          item.path === payload.inputPath
            ? { ...item, previewDataUrl: payload.previewDataUrl }
            : item,
        ),
      );
    });
  }, []);

  useEffect(() => {
    const currentPaths = new Set(images.map((img) => img.path));
    for (const path of previewRequested.current) {
      if (!currentPaths.has(path)) {
        previewRequested.current.delete(path);
        previewInFlight.current.delete(path);
      }
    }
  }, [images]);

  useEffect(() => {
    const pending = images.filter(
      (img) => !previewRequested.current.has(img.path),
    );

    for (const img of pending) {
      if (previewInFlight.current.size >= MAX_PREVIEW_CONCURRENT) break;
      previewRequested.current.add(img.path);
      previewInFlight.current.add(img.path);
      generatePreview(img.path);
    }
  }, [images]);

  const appendSelectedPaths = async (paths: string[]) => {
    const filtered = paths.filter(isSupportedImagePath);
    if (filtered.length === 0) {
      setLocalError("没有找到支持的图片文件");
      return;
    }

    const newPaths = filtered.filter(
      (path) => !images.some((item) => item.path === path),
    );
    if (newPaths.length === 0) {
      return;
    }

    const inspected = await inspectImages(newPaths);
    if (inspected.length === 0) {
      return;
    }

    setImages((current) => mergeImageInfo(current, inspected));
    setLocalError(null);
  };

  useImperativeHandle(ref, () => ({ appendSelectedPaths }), [appendSelectedPaths]);

  const handleRemovePath = (targetPath: string) => {
    previewRequested.current.delete(targetPath);
    previewInFlight.current.delete(targetPath);
    setImages((current) => current.filter((item) => item.path !== targetPath));
    setLocalError(null);
  };

  const handleClearPaths = () => {
    previewRequested.current.clear();
    previewInFlight.current.clear();
    setImages([]);
    setLocalError(null);
  };

  const handleResizeWidthChange = (value: string) => {
    setResizeWidth(value);
  };

  const handleResizeHeightChange = (value: string) => {
    setResizeHeight(value);
  };

  const buildOptions = (): ProcessingOptions | null => {
    const options: ProcessingOptions = {};

    if (convertFormat !== "none") {
      options.convertFormat = convertFormat;
    }

    if (resizeMode === "1080p") {
      options.resizeMode = "height";
      options.resizeHeight = 1080;
    }

    if (resizeMode === "720p") {
      options.resizeMode = "height";
      options.resizeHeight = 720;
    }

    if (resizeMode === "custom") {
      const width = resizeWidth ? Number(resizeWidth) : undefined;
      const height = resizeHeight ? Number(resizeHeight) : undefined;

      if (!width && !height) {
        setLocalError("请输入宽度或高度");
        return null;
      }

      if (width && height) {
        options.resizeMode = "dimensions";
        options.resizeWidth = width;
        options.resizeHeight = height;
      } else if (width) {
        options.resizeMode = "width";
        options.resizeWidth = width;
      } else if (height) {
        options.resizeMode = "height";
        options.resizeHeight = height;
      }
    }

    if (compressionType === "quality") {
      options.compressionType = compressionType;
      options.compressionQuality = {
        percent: compressionQuality,
      };
    }

    if (stripExif) {
      options.stripExif = true;
    }

    return options;
  };

  const shouldSkipProcessing = () =>
    convertFormat === "none" &&
    resizeMode === "none" &&
    compressionType === "none" &&
    !stripExif;

  const handleProcess = async () => {
    if (images.length === 0) {
      setLocalError("请先选择图片");
      return;
    }

    // Already processing: toggle pause
    if (isProcessing) {
      if (isPaused) {
        abortRef.current = false;
        pausedRef.current = false;
        setIsPaused(false);
      } else {
        abortRef.current = true;
        pausedRef.current = true;
        setIsPaused(true);
      }
      return;
    }

    const options = buildOptions();
    if (!options) {
      return;
    }

    if (shouldSkipProcessing()) {
      setImages((current) =>
        current.map((item) => ({
          ...item,
          status: "skipped" as FileStatus,
          outputSize: undefined,
          outputPath: undefined,
          errorMessage: undefined,
          processingMessage: undefined,
          durationMs: 0,
          processingStage: undefined,
          processingElapsedMs: undefined,
        })),
      );
      setLocalError(null);
      return;
    }

    setLocalError(null);
    setIsProcessing(true);
    setIsPaused(false);
    pausedRef.current = false;
    abortRef.current = false;
    setImages((current) =>
      current.map((item) => {
        if (
          item.status === "done" ||
          item.status === "error" ||
          item.status === "skipped"
        ) {
          return item;
        }
        return {
          ...item,
          status: "idle" as FileStatus,
          outputSize: undefined,
          outputPath: undefined,
          errorMessage: undefined,
          processingMessage: undefined,
          durationMs: undefined,
          processingStage: undefined,
          processingElapsedMs: undefined,
        };
      }),
    );

    try {
      const capturedImages = images.filter(
        (img) =>
          img.status !== "done" &&
          img.status !== "error" &&
          img.status !== "skipped",
      );

      if (capturedImages.length === 0) {
        return;
      }

      let nextIndex = 0;
      const workerCount = Math.min(
        Math.max(concurrency, 1),
        4,
        capturedImages.length,
      );

      const runSingle = async (image: SelectedImage) => {
        if (abortRef.current) return;

        setImages((current) =>
          current.map((item) =>
            item.path === image.path
              ? {
                  ...item,
                  status: "processing" as FileStatus,
                  errorMessage: undefined,
                  processingMessage: undefined,
                  processingStage: "preparing" as ProcessingStageEvent["stage"],
                  processingElapsedMs: 0,
                }
              : item,
          ),
        );

        if (abortRef.current) {
          setImages((current) =>
            current.map((item) =>
              item.path === image.path
                ? { ...item, status: "idle" as FileStatus, processingStage: undefined, processingElapsedMs: undefined }
                : item,
            ),
          );
          return;
        }

        const response = await processImage(
          image.path,
          options,
          outputDir || undefined,
        );

        if (abortRef.current) {
          setImages((current) =>
            current.map((item) =>
              item.path === image.path
                ? { ...item, status: "idle" as FileStatus, processingStage: undefined, processingElapsedMs: undefined }
                : item,
            ),
          );
          return;
        }

        setImages((current) =>
          current.map((item) => {
            if (item.path !== image.path) {
              return item;
            }

            if (!response) {
              return {
                ...item,
                status: "error" as FileStatus,
                outputSize: undefined,
                outputPath: undefined,
                durationMs: undefined,
                processingStage: undefined,
                processingElapsedMs: undefined,
                errorMessage: "处理失败，请检查参数或图片格式",
              };
            }

            return {
              ...item,
              status: (response.success ? "done" : "error") as FileStatus,
              outputSize: response.outputSize,
              outputPath: response.outputPath,
              durationMs: response.durationMs,
              processingStage: response.success
                ? ("done" as ProcessingStageEvent["stage"])
                : undefined,
              processingElapsedMs: response.durationMs,
              processingMessage: response.message,
              errorMessage: response.success ? undefined : response.message,
            };
          }),
        );
      };

      const runWorker = async () => {
        while (nextIndex < capturedImages.length && !abortRef.current) {
          while (pausedRef.current && !abortRef.current) {
            await new Promise<void>((resolve) => setTimeout(resolve, 100));
          }
          if (abortRef.current) break;

          const currentIndex = nextIndex;
          nextIndex += 1;
          await runSingle(capturedImages[currentIndex]);
        }
      };

      await Promise.all(
        Array.from({ length: workerCount }, () => runWorker()),
      );
      triggerGC();
    } finally {
      setIsProcessing(false);
      setIsPaused(false);
      pausedRef.current = false;
    }
  };

  return (
    <div className="space-y-6">
      <div className="space-y-4 rounded-2xl border border-stone-200 bg-white p-6 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium">已选图片</span>
            {images.length > 0 && (
              <button
                onClick={handleClearPaths}
                className="text-sm text-stone-500 transition-colors hover:text-stone-900 dark:text-zinc-400 dark:hover:text-white"
              >
                清空选中
              </button>
            )}
          </div>

          {images.length > 0 ? (() => {
            const doneCount = images.filter(i => i.status === "done" || i.status === "error" || i.status === "skipped").length;

            return (
            <div className="rounded-xl border border-stone-200 bg-stone-50 p-3 text-sm dark:border-zinc-800 dark:bg-zinc-950">
              <div className="mb-2 flex items-center justify-between text-xs text-stone-500 dark:text-zinc-400">
                <span>共 {images.length} 张 · 已完成 {doneCount}</span>
              </div>
              <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3 max-h-[425px] overflow-y-auto pr-1">
                {images.map((image) => {
                  const progressPct = stageProgress(image.processingStage);
                  const PERIMETER = 1600;

                  const borderColor =
                    image.status === "done"
                      ? "border-green-500"
                      : image.status === "error"
                        ? "border-red-400"
                        : "border-stone-200 dark:border-zinc-600";

                  const borderWidth =
                    image.status === "done" || image.status === "error"
                      ? "border-2"
                      : "border";

                  return (
                    <div
                      key={image.path}
                      className={`group relative rounded-xl bg-white transition-colors dark:bg-zinc-900 overflow-hidden ${borderWidth} ${borderColor}`}
                    >
                      <button
                        onClick={() => handleRemovePath(image.path)}
                        disabled={isProcessing}
                        className="absolute top-1.5 right-1.5 z-10 flex h-5 w-5 items-center justify-center rounded-full bg-black/50 text-xs text-white opacity-0 transition-opacity hover:bg-black/70 hover:opacity-100 group-hover:opacity-100 disabled:hidden"
                        aria-label={`移除 ${image.fileName}`}
                      >
                        ×
                      </button>

                      <div className="aspect-[4/3] bg-stone-100 dark:bg-zinc-800">
                        {image.previewDataUrl ? (
                          <img
                            src={image.previewDataUrl}
                            alt={image.fileName}
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center text-sm font-medium text-stone-400 dark:text-zinc-500">
                            {image.fileName.split(".").pop()?.toUpperCase() || "IMG"}
                          </div>
                        )}
                      </div>

                      {image.status === "processing" && (
                        <svg
                          className="absolute inset-0 w-full h-full pointer-events-none"
                          viewBox="0 0 400 300"
                          preserveAspectRatio="none"
                        >
                          <rect
                            x="2" y="2" width="396" height="296" rx="18"
                            fill="none"
                            stroke="#eab308"
                            strokeWidth="4"
                            vectorEffect="non-scaling-stroke"
                            strokeDasharray={PERIMETER}
                            strokeDashoffset={PERIMETER * (1 - Math.min(100, progressPct) / 100)}
                            strokeLinecap="round"
                          />
                        </svg>
                      )}

                      <div className="p-2 space-y-0">
                        <p className="truncate text-xs font-medium leading-tight" title={image.fileName}>
                          {image.fileName}
                        </p>
                        <p className="text-[11px] leading-[1.15] text-stone-500 dark:text-zinc-500">
                          {formatBytes(image.size)} · {image.width} × {image.height}
                        </p>
                        {(image.outputSize != null || typeof image.durationMs === "number") && (
                          <p className="text-[11px] leading-[1.15] text-stone-500 dark:text-zinc-500">
                            {image.outputSize != null
                              ? `${formatBytes(image.outputSize)}`
                              : ""}
                            {typeof image.durationMs === "number" &&
                              ` · ${(image.durationMs / 1000).toFixed(1)}s`}
                          </p>
                        )}
                        {image.status === "processing" && (
                          <p className="text-[11px] leading-[1.15] text-yellow-500 dark:text-yellow-400">
                            {stageLabel(image.processingStage)}
                          </p>
                        )}
                        {image.errorMessage && (
                          <p className="text-[11px] leading-[1.15] text-red-500 truncate" title={image.errorMessage}>
                            {image.errorMessage}
                          </p>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
            );
          })() : (
            <div className="rounded-xl border border-dashed border-stone-300 bg-stone-50 p-8 text-center text-sm text-stone-400 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-500">
              在左侧面板选择图片或拖拽图片到此处
            </div>
          )}
        </div>

        <div className="border-t border-stone-200 pt-4 dark:border-zinc-800">
          <label className="mb-2 block text-sm font-medium">缩放</label>
          <div className="mb-3 flex gap-2">
            {[
              ["none", "不缩放"],
              ["1080p", "1080p"],
              ["720p", "720p"],
              ["custom", "自定义"],
            ].map(([value, label]) => (
              <button
                key={value}
                onClick={() => setResizeMode(value as ResizeMode)}
                className={`flex-1 rounded-lg py-2 transition-colors ${
                  resizeMode === value
                    ? "bg-blue-600 text-white"
                    : "bg-stone-100 text-stone-700 hover:bg-stone-200 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {resizeMode === "1080p" && (
            <p className="text-xs text-stone-500 dark:text-zinc-500">
              高度缩放到 1080 像素，宽度自适应。若原图更小则不放大。
            </p>
          )}

          {resizeMode === "720p" && (
            <p className="text-xs text-stone-500 dark:text-zinc-500">
              高度缩放到 720 像素，宽度自适应。若原图更小则不放大。
            </p>
          )}

          {resizeMode === "custom" && (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <input
                  type="number"
                  value={resizeWidth}
                  onChange={(event) => handleResizeWidthChange(event.target.value)}
                  className="w-full rounded-lg border border-stone-300 bg-stone-50 px-3 py-2 dark:border-zinc-700 dark:bg-zinc-950"
                  placeholder="宽度（自适应）"
                />
                <input
                  type="number"
                  value={resizeHeight}
                  onChange={(event) =>
                    handleResizeHeightChange(event.target.value)
                  }
                  className="w-full rounded-lg border border-stone-300 bg-stone-50 px-3 py-2 dark:border-zinc-700 dark:bg-zinc-950"
                  placeholder="高度（自适应）"
                />
              </div>
            </div>
          )}
        </div>

        <div className="border-t border-stone-200 pt-4 dark:border-zinc-800">
          <label className="mb-2 block text-sm font-medium">格式转换</label>
          <div className="flex gap-2">
            {[
              [
                "none",
                "保持原格式",
                "输出文件保持原始格式，不额外做格式转换。",
              ],
              [
                "jpg",
                "转 JPG",
                "JPG 属于有损压缩格式，通常更适合照片，文件体积通常更小，但不支持透明背景。",
              ],
              [
                "png",
                "转 PNG",
                "PNG 属于无损格式，适合透明背景、图标和需要保留细节的图片，但文件体积通常更大。",
              ],
            ].map(([value, label, hint]) => (
              <div key={value} className="group relative flex-1">
                <button
                  onClick={() => setConvertFormat(value as ConvertFormat)}
                  className={`w-full rounded-lg py-2 transition-colors ${
                    convertFormat === value
                      ? "bg-blue-600 text-white"
                      : "bg-stone-100 text-stone-700 hover:bg-stone-200 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700"
                  }`}
                >
                  {label}
                </button>
                {value !== "none" && (
                  <div className="pointer-events-none absolute left-1/2 top-full z-30 mt-2 w-60 -translate-x-1/2 rounded-xl border border-stone-200 bg-stone-50 px-3 py-2 text-left text-xs leading-5 text-stone-700 opacity-0 shadow-xl ring-1 ring-black/5 transition duration-100 group-hover:opacity-100 group-focus-within:opacity-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:ring-white/10">
                    {hint}
                  </div>
                )}
              </div>
            ))}
          </div>

          {compressionFormat === "jpg" && (
            <div className="mt-3">
                <div>
                  <div className="mb-1 flex justify-between text-sm">
                    <span className="text-stone-700 dark:text-zinc-300">JPG 质量</span>
                    <span>{compressionQuality}</span>
                  </div>
                  <input
                    type="range"
                    min="50"
                    max="100"
                    value={compressionQuality}
                    onChange={(event) =>
                      setCompressionQuality(Number(event.target.value))
                    }
                    className="w-full"
                  />
                </div>
            </div>
          )}
        </div>

        <div className="border-t border-stone-200 pt-4 dark:border-zinc-800">
        <button
          onClick={handleProcess}
          disabled={images.length === 0 || allDone}
          className={`w-full rounded-xl py-4 text-lg font-medium text-white transition-colors ${
            allDone
              ? "bg-stone-400 cursor-not-allowed dark:bg-zinc-600"
              : isProcessing && !isPaused
                ? "bg-amber-500 hover:bg-amber-600"
                : isPaused
                  ? "bg-green-600 hover:bg-green-700"
                  : "bg-blue-600 hover:bg-blue-700 disabled:bg-stone-300 disabled:text-stone-500 dark:disabled:bg-zinc-700 dark:disabled:text-zinc-500"
          }`}
        >
          {allDone
            ? "已完成"
            : isProcessing && !isPaused
              ? `处理中 ${completedCount}/${images.length} · 点击暂停`
              : isPaused
                ? `已暂停 ${completedCount}/${images.length} · 点击继续`
                : `开始处理 ${images.length || ""}${images.length ? " 张图片" : ""}`}
        </button>

        {displayError && (
          <div className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200">
            {displayError}
          </div>
        )}
        </div>
      </div>
    </div>
  );
});
