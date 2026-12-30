import { useCallback, useEffect, useRef, useState } from 'react';
import {
  desktopApi,
  type DownloadedUpdateResult,
  type UpdateDownloadProgress,
} from './api';
import { extractErrorMessage } from './validation';

export interface UpdateDownloadState {
  downloading: boolean;
  progress: UpdateDownloadProgress | null;
  downloaded: DownloadedUpdateResult | null;
  error: string | null;
  startDownload: (url: string, expectedSha256: string) => Promise<void>;
  cancelDownload: () => Promise<void>;
  openFile: (filePath: string, revealInFolder?: boolean) => Promise<void>;
  reset: () => void;
}

export function useUpdateDownload(): UpdateDownloadState {
  const [downloading, setDownloading] = useState(false);
  const [progress, setProgress] = useState<UpdateDownloadProgress | null>(null);
  const [downloaded, setDownloaded] = useState<DownloadedUpdateResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    const unlistenPromise = desktopApi.onUpdateDownloadProgress((evt) => {
      if (!mountedRef.current) return;
      setProgress(evt);
      if (evt.status === 'cancelled' || evt.status === 'failed') {
        setDownloading(false);
        if (evt.error) setError(evt.error);
      }
    });
    return () => {
      mountedRef.current = false;
      void unlistenPromise.then((fn) => fn()).catch(() => {});
    };
  }, []);

  const startDownload = useCallback(async (url: string, expectedSha256: string) => {
    setError(null);
    setDownloaded(null);
    setProgress(null);
    setDownloading(true);
    try {
      const result = await desktopApi.downloadUpdate(url, expectedSha256);
      if (mountedRef.current) {
        setDownloaded(result);
      }
    } catch (err: unknown) {
      if (mountedRef.current) {
        setError(extractErrorMessage(err));
      }
    } finally {
      if (mountedRef.current) {
        setDownloading(false);
      }
    }
  }, []);

  const cancelDownload = useCallback(async () => {
    try {
      await desktopApi.cancelUpdateDownload();
    } catch (err: unknown) {
      if (mountedRef.current) {
        setError(extractErrorMessage(err));
      }
    }
  }, []);

  const openFile = useCallback(async (filePath: string, revealInFolder = false) => {
    setError(null);
    try {
      await desktopApi.openDownloadedFile(filePath, revealInFolder);
    } catch (err: unknown) {
      if (mountedRef.current) {
        setError(extractErrorMessage(err));
      }
    }
  }, []);

  const reset = useCallback(() => {
    setDownloading(false);
    setProgress(null);
    setDownloaded(null);
    setError(null);
  }, []);

  return {
    downloading,
    progress,
    downloaded,
    error,
    startDownload,
    cancelDownload,
    openFile,
    reset,
  };
}
