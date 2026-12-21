//go:build android && cgo

package main

/*
#include <jni.h>

static JavaVM* folderPickerVM = NULL;
static jobject folderPickerBridge = NULL;

static JNIEnv* folderPickerGetEnv(int* needsDetach) {
	*needsDetach = 0;
	if (folderPickerVM == NULL) return NULL;
	JNIEnv* env = NULL;
	jint r = (*folderPickerVM)->GetEnv(folderPickerVM, (void**)&env, JNI_VERSION_1_6);
	if (r == JNI_EDETACHED) {
		if ((*folderPickerVM)->AttachCurrentThread(folderPickerVM, &env, NULL) != 0) return NULL;
		*needsDetach = 1;
	} else if (r != JNI_OK) {
		return NULL;
	}
	return env;
}

static void folderPickerReleaseEnv(int needsDetach) {
	if (needsDetach && folderPickerVM != NULL) {
		(*folderPickerVM)->DetachCurrentThread(folderPickerVM);
	}
}

static void folderPickerStoreBridge(JNIEnv* env, jobject bridge) {
	if (folderPickerVM == NULL) {
		(*env)->GetJavaVM(env, &folderPickerVM);
	}
	if (folderPickerBridge != NULL) {
		(*env)->DeleteGlobalRef(env, folderPickerBridge);
	}
	folderPickerBridge = (*env)->NewGlobalRef(env, bridge);
}

static int folderPickerCall(int id) {
	if (folderPickerBridge == NULL) return 0;
	int detach = 0;
	JNIEnv* env = folderPickerGetEnv(&detach);
	if (env == NULL) return 0;
	int ok = 0;
	jclass cls = (*env)->GetObjectClass(env, folderPickerBridge);
	if (cls != NULL) {
		jmethodID mid = (*env)->GetMethodID(env, cls, "showDirectoryPicker", "(ILjava/lang/String;)V");
		if (mid != NULL) {
			jstring arg = (*env)->NewStringUTF(env, "{}");
			(*env)->CallVoidMethod(env, folderPickerBridge, mid, (jint)id, arg);
			if ((*env)->ExceptionCheck(env)) {
				(*env)->ExceptionClear(env);
			} else {
				ok = 1;
			}
			if (arg != NULL) (*env)->DeleteLocalRef(env, arg);
		} else {
			(*env)->ExceptionClear(env);
		}
		(*env)->DeleteLocalRef(env, cls);
	}
	folderPickerReleaseEnv(detach);
	return ok;
}

static const char* folderPickerJStringChars(JNIEnv* env, jstring s) {
	if (s == NULL) return NULL;
	return (*env)->GetStringUTFChars(env, s, NULL);
}

static void folderPickerReleaseJString(JNIEnv* env, jstring s, const char* chars) {
	if (s != NULL && chars != NULL) (*env)->ReleaseStringUTFChars(env, s, chars);
}
*/
import "C"

import (
	"context"
	"errors"
	"sync"
	"time"
)

var (
	androidFolderPickMu      sync.Mutex
	androidFolderPickWaiters = map[int]chan string{}
	androidFolderPickNextID  int
)

// Java WailsBridge.initialize() 通过这个 JNI 方法把自身引用交给 Go，
// 之后 Go 才能调用 WailsBridge.showDirectoryPicker。
//
//export Java_com_wails_app_WailsBridge_nativeSetDirectoryBridge
func Java_com_wails_app_WailsBridge_nativeSetDirectoryBridge(env *C.JNIEnv, obj C.jobject) {
	C.folderPickerStoreBridge(env, obj)
}

//export Java_com_wails_app_WailsBridge_nativeDirectoryPickerResult
func Java_com_wails_app_WailsBridge_nativeDirectoryPickerResult(env *C.JNIEnv, obj C.jobject, callbackID C.jint, jpath C.jstring) {
	cpath := C.folderPickerJStringChars(env, jpath)
	if cpath == nil {
		return
	}
	path := C.GoString(cpath)
	C.folderPickerReleaseJString(env, jpath, cpath)
	if path != "" {
		androidFolderPickDeliver(int(callbackID), path)
	}
}

//export Java_com_wails_app_WailsBridge_nativeDirectoryPickerDone
func Java_com_wails_app_WailsBridge_nativeDirectoryPickerDone(env *C.JNIEnv, obj C.jobject, callbackID C.jint) {
	androidFolderPickDeliver(int(callbackID), "")
}

func androidFolderPickDeliver(id int, path string) {
	androidFolderPickMu.Lock()
	ch := androidFolderPickWaiters[id]
	androidFolderPickMu.Unlock()
	if ch == nil {
		return
	}
	// 结果通道容量为 1：有路径时 Done 的空值会落到 default，不会把它覆盖掉。
	select {
	case ch <- path:
	default:
	}
}

// pickAndroidFolder 打开 Android 的 Storage Access Framework 目录选择器并
// 等待 Java 端把选中的目录复制到应用私有目录后返回路径。
func pickAndroidFolder(ctx context.Context) (string, error) {
	androidFolderPickMu.Lock()
	androidFolderPickNextID++
	id := androidFolderPickNextID
	ch := make(chan string, 1)
	androidFolderPickWaiters[id] = ch
	androidFolderPickMu.Unlock()
	defer func() {
		androidFolderPickMu.Lock()
		delete(androidFolderPickWaiters, id)
		androidFolderPickMu.Unlock()
	}()

	if C.folderPickerCall(C.int(id)) == 0 {
		return "", errors.New("无法打开系统文件夹选择器")
	}

	timer := time.NewTimer(10 * time.Minute)
	defer timer.Stop()
	select {
	case path := <-ch:
		return path, nil
	case <-ctx.Done():
		return "", ctx.Err()
	case <-timer.C:
		return "", errors.New("选择文件夹超时")
	}
}
