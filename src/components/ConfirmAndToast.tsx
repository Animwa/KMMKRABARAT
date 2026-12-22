import { useEffect, useRef } from "react";
import { ToastItem } from "../types";

interface ConfirmModalProps {
  message: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}

export function ConfirmModal({ message, onCancel, onConfirm }: ConfirmModalProps) {
  const cancelBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (message) {
      cancelBtnRef.current?.focus();
    }
  }, [message]);

  useEffect(() => {
    if (!message) return;
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onCancel();
      }
    };
    document.addEventListener("keydown", handleKey);
    return () => document.removeEventListener("keydown", handleKey);
  }, [message, onCancel]);

  if (!message) return null;

  return (
    <div
      id="confirm-modal"
      className="fixed inset-0 z-[60] bg-slate-900/70 backdrop-blur-sm flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div className="confirm-card">
        <h2 id="confirm-title">Konfirmasi tindakan</h2>
        <p id="confirm-message">{message}</p>
        <div className="confirm-actions">
          <button
            ref={cancelBtnRef}
            type="button"
            className="confirm-cancel"
            onClick={onCancel}
          >
            Batal
          </button>
          <button type="button" className="confirm-accept" onClick={onConfirm}>
            Lanjutkan
          </button>
        </div>
      </div>
    </div>
  );
}

interface ToastRegionProps {
  toasts: ToastItem[];
}

export function ToastRegion({ toasts }: ToastRegionProps) {
  return (
    <div className="toast-region" role="status" aria-live="polite" aria-atomic="true">
      {toasts.map((toast) => (
        <div key={toast.id} className="toast-message" data-type={toast.type}>
          {toast.message}
        </div>
      ))}
    </div>
  );
}
