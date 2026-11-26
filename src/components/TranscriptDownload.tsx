"use client";
import { useEffect, useRef, useState } from "react";
import type { LocalJob } from "@/lib/storage/jobs";
import {
  acquireStoredJob,
  renewLease,
  releaseLease,
  savePdfExport,
} from "@/lib/storage/jobs";
import { createPdf } from "@/lib/pdf/client";
import { documentFileStem } from "@/lib/pdf/naming";
import { transcriptBody } from "@/lib/transcription/document";
import { createAudioLog } from "@/lib/audio/diagnostics";
import { useScreenWakeLock, wakeLockMessage } from "@/hooks/useScreenWakeLock";
import { scrollToControl } from "@/lib/client/scroll";

export default function TranscriptDownload({
  local,
  disabled,
  onError,
  onSaved,
  onBusyChange,
}: {
  local: LocalJob;
  disabled: boolean;
  onError: (message: string) => void;
  onSaved: () => Promise<void>;
  onBusyChange: (busy: boolean) => void;
}) {
  const document = local.processing!.transcriptDocument!;
  const [busy, setBusy] = useState(false),
    [url, setUrl] = useState("");
  const controller = useRef<AbortController | null>(null),
    mounted = useRef(true);
  const wake = useScreenWakeLock(busy, local.job.id);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      controller.current?.abort();
    };
  }, []);
  useEffect(
    () => () => {
      if (url) URL.revokeObjectURL(url);
    },
    [url],
  );
  async function prepare() {
    if (busy || disabled || controller.current) return;
    const aborter = new AbortController();
    controller.current = aborter;
    setBusy(true);
    onBusyChange(true);
    let token: string | undefined,
      heartbeat: ReturnType<typeof setInterval> | undefined;
    const log = createAudioLog(local.job.id);
    try {
      const stored = await acquireStoredJob(local.job.id);
      token = stored.token;
      const current = stored.local.processing?.transcriptDocument;
      if (!current || current.updatedAt !== document.updatedAt)
        throw new Error("La sbobinatura è cambiata. Riapri la lezione.");
      if (
        stored.local.transcriptPdfExport &&
        !window.confirm(
          "Il PDF della sbobinatura è già stato creato. Vuoi ricrearlo?",
        )
      )
        return;
      heartbeat = setInterval(() => {
        void renewLease(local.job.id, token!).catch(() =>
          aborter.abort("lease-lost"),
        );
      }, 5000);
      log("transcript-pdf.start", { sections: current.sections.length });
      const blob = await createPdf(
        current,
        transcriptBody(current),
        aborter.signal,
        (event, details) => log(`transcript-${event}`, { ...details }),
      );
      if (!mounted.current || aborter.signal.aborted) return;
      log("transcript-pdf.complete", { bytes: blob.size });
      try {
        await savePdfExport(
          local.job.id,
          {
            createdAt: new Date().toISOString(),
            documentUpdatedAt: current.updatedAt,
            byteLength: blob.size,
            timingSummary: null,
          },
          token,
          "transcript",
        );
        await onSaved();
      } catch {
        log(
          "transcript-pdf.history.failed",
          { code: "PDF_HISTORY_STORAGE" },
          "error",
        );
        onError(
          "La sbobinatura è pronta, ma lo storico locale non è stato salvato. Scarica il PDF per conservarlo.",
        );
      }
      if (!mounted.current || aborter.signal.aborted) return;
      setUrl(URL.createObjectURL(blob));
      scrollToControl("transcript-pdf-download", true);
    } catch (error) {
      if (!aborter.signal.aborted && mounted.current) {
        log(
          "transcript-pdf.failed",
          { code: "TRANSCRIPT_PDF_FAILED" },
          "error",
        );
        onError(
          error instanceof Error
            ? error.message
            : "PDF della sbobinatura non disponibile.",
        );
      }
    } finally {
      clearInterval(heartbeat);
      if (token) await releaseLease(local.job.id, token).catch(() => {});
      controller.current = null;
      if (mounted.current) setBusy(false);
      onBusyChange(false);
    }
  }
  return (
    <section
      className="transcript-download"
      aria-label="PDF della sbobinatura incluso"
    >
      <h3>La sbobinatura è inclusa</h3>
      <p className="local-note">
        Conserva il testo riconosciuto e i riferimenti temporali, prima delle
        correzioni della lezione. La generazione di questo PDF avviene sul
        dispositivo e non usa OpenAI.
      </p>
      {disabled && !busy && (
        <p className="local-note">
          Puoi scaricarla al termine dell’elaborazione oppure dopo aver messo in
          pausa la lezione.
        </p>
      )}
      {!url && (
        <button
          className="button button-secondary"
          disabled={disabled || busy}
          onClick={() => void prepare()}
        >
          {busy ? "Preparazione sbobinatura…" : "Prepara PDF sbobinatura"}
        </button>
      )}
      {busy && (
        <div role="status">
          <p>{wakeLockMessage(wake)}</p>
          <progress aria-label="Creazione PDF sbobinatura" />
          <button
            className="text-button"
            onClick={() => controller.current?.abort()}
          >
            Annulla PDF sbobinatura
          </button>
        </div>
      )}
      {url && (
        <div className="pdf-actions">
          <a
            id="transcript-pdf-download"
            className="button"
            href={url}
            download={`${documentFileStem(document)}.pdf`}
          >
            Scarica PDF sbobinatura
          </a>
          <a
            className="text-button"
            href={url}
            target="_blank"
            rel="noopener noreferrer"
          >
            Apri sbobinatura
          </a>
        </div>
      )}
    </section>
  );
}
