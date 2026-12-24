"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import type { StatusResult } from "@/app/api/status/route";

type Statuses = Record<string, StatusResult>;

// One poll for the whole page. Pauses while the tab is hidden and checks again when it comes back.
export function useServiceStatus(enabled: boolean, intervalSec: number) {
  const [statuses, setStatuses] = useState<Statuses | null>(null);
  const [scanning, setScanning] = useState(false);
  const inFlight = useRef(false);

  const refresh = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setScanning(true);
    try {
      const res = await fetch("/api/status", { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setStatuses((await res.json()) as Statuses);
    } catch {
      setStatuses((prev) =>
        Object.fromEntries(
          Object.keys(prev ?? {}).map((id) => [id, { up: false, error: "Dashboard unreachable" }]),
        ),
      );
    } finally {
      inFlight.current = false;
      setScanning(false);
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    let timer: ReturnType<typeof setInterval> | undefined;
    const start = () => {
      clearInterval(timer);
      if (document.hidden) return;
      void refresh();
      timer = setInterval(refresh, intervalSec * 1000);
    };
    start();
    document.addEventListener("visibilitychange", start);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", start);
    };
  }, [enabled, intervalSec, refresh]);

  return { statuses, scanning, refresh };
}

export function ScanStatusButton({ scanning, onClick }: { scanning: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={scanning}
      aria-label="Check status"
      className="inline-flex h-12 shrink-0 items-center gap-2 rounded-xl border border-white/10 bg-white/5 px-3 text-sm text-white/80 transition hover:border-white/20 hover:bg-white/10 hover:text-white disabled:opacity-60"
    >
      <RefreshCw className={cn("size-4", scanning && "animate-spin")} />
      <span className="hidden sm:inline">{scanning ? "Checking…" : "Check status"}</span>
    </button>
  );
}

export function StatusDot({ status }: { status: StatusResult | undefined }) {
  const label =
    !status
      ? "Checking…"
      : status.authPortal
        ? `Authelia portal · service not checked${status.status ? ` · HTTP ${status.status}` : ""}`
        : status.up
          ? `Online · ${status.latency} ms${status.status ? ` · HTTP ${status.status}` : ""}`
          : `Offline${status.error ? ` · ${status.error}` : status.status ? ` · HTTP ${status.status}` : ""}`;

  return (
    <Tooltip>
      <TooltipTrigger
        render={<span />}
        className="relative flex size-2.5 shrink-0"
        aria-label={label}
        onClick={(e) => e.preventDefault()}
      >
        {status?.up && (
          <span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-400 opacity-40" />
        )}
        <span
          className={cn(
            "relative inline-flex size-2.5 rounded-full",
            !status && "animate-pulse bg-zinc-500",
            status?.authPortal && "bg-amber-400",
            status?.up === true && "bg-emerald-400",
            status?.up === false && !status.authPortal && "bg-rose-500",
          )}
        />
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}
