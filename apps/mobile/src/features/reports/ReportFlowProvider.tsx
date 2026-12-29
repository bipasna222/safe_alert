import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, type Dispatch, type ReactNode } from 'react';
import { uploadToCloudinary, UploadError, type LocalMedia, type UploadHandle } from '@/api/cloudinary';
import { errorMessageKey } from '@/api/errors';
import type { ReportKind } from '@/api';
import type { TranslationKey } from '@/i18n';
import { newId } from '@/utils/id';
import { createDraft, draftReducer, type DraftAction, type ReportDraft } from './draft';

/**
 * State for one report flow (category → location → details → review). Uploads are owned here,
 * not by a screen, so they keep running while the person moves between steps; they are
 * cancelled only when the whole flow is left.
 */

interface ReportFlowValue {
  draft: ReportDraft;
  dispatch: Dispatch<DraftAction>;
  addEvidence: (local: LocalMedia) => void;
  retryEvidence: (localId: string) => void;
  removeEvidence: (localId: string) => void;
  /** After a successful submit: leaving the flow no longer asks to discard. */
  allowExit: () => void;
  isExitAllowed: () => boolean;
}

const ReportFlowContext = createContext<ReportFlowValue | null>(null);

export function uploadErrorKey(error: unknown): TranslationKey {
  if (error instanceof UploadError) {
    if (error.reason === 'not_configured') return 'report.details.notConfigured';
    if (error.reason === 'too_large') return 'report.details.tooLarge';
    return 'report.details.uploadFailed';
  }
  return errorMessageKey(error);
}

export function ReportFlowProvider({ kind, children }: { kind: ReportKind; children: ReactNode }) {
  const [draft, dispatch] = useReducer(draftReducer, kind, (k) => createDraft(k));
  const uploads = useRef(new Map<string, UploadHandle>());
  const draftRef = useRef(draft);
  useEffect(() => {
    draftRef.current = draft;
  }, [draft]);
  const exitAllowed = useRef(false);
  const allowExit = useCallback(() => {
    exitAllowed.current = true;
  }, []);
  const isExitAllowed = useCallback(() => exitAllowed.current, []);

  useEffect(() => {
    const handles = uploads.current;
    return () => {
      handles.forEach((handle) => handle.abort());
      handles.clear();
    };
  }, []);

  const start = useCallback((localId: string, local: LocalMedia) => {
    dispatch({ type: 'updateEvidence', localId, patch: { status: 'uploading', progress: 0, error: undefined } });
    const handle = uploadToCloudinary(local, (progress) => dispatch({ type: 'updateEvidence', localId, patch: { progress } }));
    uploads.current.set(localId, handle);
    handle.promise
      .then((remote) => dispatch({ type: 'updateEvidence', localId, patch: { status: 'uploaded', progress: 1, remote } }))
      .catch((error: unknown) => {
        if (!uploads.current.has(localId)) return; // removed meanwhile
        dispatch({ type: 'updateEvidence', localId, patch: { status: 'failed', error: uploadErrorKey(error) } });
      })
      .finally(() => {
        if (uploads.current.get(localId) === handle) uploads.current.delete(localId);
      });
  }, []);

  const addEvidence = useCallback(
    (local: LocalMedia) => {
      const localId = newId();
      dispatch({ type: 'addEvidence', item: { localId, local, status: 'uploading', progress: 0 } });
      start(localId, local);
    },
    [start],
  );

  const retryEvidence = useCallback(
    (localId: string) => {
      const item = draftRef.current.evidence.find((entry) => entry.localId === localId);
      if (item) start(localId, item.local);
    },
    [start],
  );

  const removeEvidence = useCallback((localId: string) => {
    const handle = uploads.current.get(localId);
    uploads.current.delete(localId);
    handle?.abort();
    dispatch({ type: 'removeEvidence', localId });
  }, []);

  const value = useMemo(
    () => ({ draft, dispatch, addEvidence, retryEvidence, removeEvidence, allowExit, isExitAllowed }),
    [draft, addEvidence, retryEvidence, removeEvidence, allowExit, isExitAllowed],
  );
  return <ReportFlowContext.Provider value={value}>{children}</ReportFlowContext.Provider>;
}

export function useReportFlow(): ReportFlowValue {
  const value = useContext(ReportFlowContext);
  if (!value) throw new Error('useReportFlow must be used inside <ReportFlowProvider>');
  return value;
}
