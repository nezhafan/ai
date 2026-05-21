import { useEffect, useRef, useState, type DragEvent } from "react";
import {
  ImageProcessor,
  isSupportedImagePath,
  extractPathsFromDrop,
  type ImageProcessorHandle,
} from "./components/ImageProcessor";
import {
  getDefaultOutputDirectory,
  selectOutputDirectory,
  selectImageFiles,
  selectImageFolder,
} from "./lib/wails";

function shortenPath(path: string) {
  if (!path) {
    return "选择输出文件夹";
  }

  const parts = path.split(/[\\/]/).filter(Boolean);
  if (parts.length === 0) {
    return path;
  }

  return parts[parts.length - 1];
}

export default function App() {
  const [outputDir, setOutputDir] = useState("");
  const [concurrency, setConcurrency] = useState(2);
  const [dragActive, setDragActive] = useState(false);
  const [stripExif, setStripExif] = useState(false);
  const imageProcessorRef = useRef<ImageProcessorHandle>(null);

  useEffect(() => {
    let cancelled = false;

    const loadDefaultOutputDir = async () => {
      try {
        const defaultDir = await getDefaultOutputDirectory();
        if (!cancelled) {
          setOutputDir(defaultDir ?? "");
        }
      } catch {
        if (!cancelled) {
          setOutputDir("");
        }
      }
    };

    void loadDefaultOutputDir();

    return () => {
      cancelled = true;
    };
  }, []);

  const handleSelectOutputDir = async () => {
    const selected = await selectOutputDirectory();
    if (selected) {
      setOutputDir(selected);
    }
  };

  const handleSelectFiles = async () => {
    const selected = await selectImageFiles();
    if (selected && selected.length > 0) {
      imageProcessorRef.current?.appendSelectedPaths(selected);
    }
  };

  const handleSelectFolder = async () => {
    const selected = await selectImageFolder();
    if (selected && selected.length > 0) {
      imageProcessorRef.current?.appendSelectedPaths(selected);
    }
  };

  const handleDrop = async (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragActive(false);

    const droppedPaths = extractPathsFromDrop(event);
    if (droppedPaths.length > 0) {
      imageProcessorRef.current?.appendSelectedPaths(droppedPaths);
    }
  };

  return (
    <div className="dark min-h-screen bg-zinc-950 text-zinc-50">
      <div className="flex min-h-screen flex-col lg:h-screen lg:flex-row">
        <aside className="flex w-full flex-col border-b border-zinc-800 bg-zinc-900/92 p-5 backdrop-blur lg:w-80 lg:border-b-0 lg:border-r">
          <div className="space-y-5">
            <div className="space-y-2.5">
              <button
                onClick={handleSelectFiles}
                className="flex w-full items-center gap-3 rounded-xl border border-zinc-700/60 bg-zinc-900/80 px-4 py-3.5 text-left transition-all hover:border-zinc-500 hover:bg-zinc-900 active:scale-[0.99]"
              >
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-blue-500/10 text-lg">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="text-blue-400">
                    <rect x="3" y="3" width="18" height="18" rx="2" ry="2"/>
                    <circle cx="8.5" cy="8.5" r="1.5"/>
                    <polyline points="21 15 16 10 5 21"/>
                  </svg>
                </span>
                <div className="min-w-0">
                  <p className="text-sm font-medium text-zinc-200">选择图片</p>
                  <p className="text-xs text-zinc-500">支持多选，JPG / PNG / WebP 等</p>
                </div>
              </button>

              <button
                onClick={handleSelectFolder}
                className="flex w-full items-center gap-3 rounded-xl border border-zinc-700/60 bg-zinc-900/80 px-4 py-3.5 text-left transition-all hover:border-zinc-500 hover:bg-zinc-900 active:scale-[0.99]"
              >
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-emerald-500/10 text-lg">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="text-emerald-400">
                    <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/>
                  </svg>
                </span>
                <div className="min-w-0">
                  <p className="text-sm font-medium text-zinc-200">选择文件夹</p>
                  <p className="text-xs text-zinc-500">批量导入整个目录</p>
                </div>
              </button>

              <div
                onDragEnter={(event) => {
                  event.preventDefault();
                  setDragActive(true);
                }}
                onDragOver={(event) => {
                  event.preventDefault();
                  setDragActive(true);
                }}
                onDragLeave={(event) => {
                  event.preventDefault();
                  setDragActive(false);
                }}
                onDrop={handleDrop}
                className={`flex items-center justify-center gap-2 rounded-xl border-2 border-dashed px-4 py-3 transition-colors ${
                  dragActive
                    ? "border-blue-400 bg-blue-500/10"
                    : "border-zinc-700/40 bg-zinc-950/60"
                }`}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={`shrink-0 ${dragActive ? "text-blue-400" : "text-zinc-500"}`}>
                  <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
                  <polyline points="17 8 12 3 7 8"/>
                  <line x1="12" y1="3" x2="12" y2="15"/>
                </svg>
                <span className={`text-xs ${dragActive ? "text-blue-400" : "text-zinc-500"}`}>
                  {dragActive ? "松开以添加图片" : "拖拽图片到此处"}
                </span>
              </div>
            </div>

            <div>
              <p className="mb-2 text-sm font-medium">输出文件夹</p>
              <button
                onClick={handleSelectOutputDir}
                className="flex w-full items-center gap-3 rounded-lg border border-zinc-700 bg-zinc-950 px-4 py-3 text-left text-sm text-zinc-300 transition-colors hover:border-zinc-500"
                title={outputDir}
              >
                <span className="text-base text-zinc-400" aria-hidden="true">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/>
                    <line x1="12" y1="11" x2="12" y2="17"/>
                    <line x1="9" y1="14" x2="15" y2="14"/>
                  </svg>
                </span>
                <span className="min-w-0 flex-1 truncate">
                  {shortenPath(outputDir)}
                </span>
                <span className="text-xs text-zinc-500" aria-hidden="true">
                  更换
                </span>
              </button>
            </div>

            <div>
              <div className="mb-2 flex items-center justify-between">
                <p className="text-sm font-medium">同时处理图片数</p>
                <span className="text-sm text-zinc-400">{concurrency}</span>
              </div>
              <div className="rounded-xl border border-zinc-700 bg-zinc-950 px-4 py-3">
                <input
                  type="range"
                  min="1"
                  max="4"
                  step="1"
                  value={concurrency}
                  onChange={(event) =>
                    setConcurrency(Number(event.target.value))
                  }
                  className="h-2 w-full cursor-pointer appearance-none rounded-full bg-zinc-700 accent-blue-500"
                />
                <div className="mt-2 flex justify-between text-xs text-zinc-500">
                  <span>1</span>
                  <span>2</span>
                  <span>3</span>
                  <span>4</span>
                </div>
              </div>
            </div>

            <div>
              <p className="mb-2 text-sm font-medium">选项</p>
              <label className="flex cursor-pointer items-center gap-3 rounded-lg border border-zinc-700/60 bg-zinc-900/80 px-4 py-3 transition-colors hover:border-zinc-500">
                <input
                  type="checkbox"
                  checked={stripExif}
                  onChange={(e) => setStripExif(e.target.checked)}
                  className="h-4 w-4 rounded border-zinc-600 bg-zinc-800 accent-blue-500"
                />
                <span className="text-sm text-zinc-300">去除位置信息</span>
              </label>
            </div>
          </div>

          <div className="mt-auto pt-8 text-xs text-zinc-500">
            <div className="border-t border-zinc-800 pt-4">
              所有处理在本地完成
              <br />
              图片不会上传到服务器
            </div>
          </div>
        </aside>

        <main className="flex-1 overflow-auto">
          <div className="mx-auto max-w-7xl p-5 lg:p-8">
            <ImageProcessor
              ref={imageProcessorRef}
              outputDir={outputDir}
              concurrency={concurrency}
              stripExif={stripExif}
            />
          </div>
        </main>
      </div>
    </div>
  );
}
