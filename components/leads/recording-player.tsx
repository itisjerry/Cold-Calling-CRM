"use client";
import * as React from "react";
import { Play, Pause, ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function RecordingPlayer({ url, durationSec }: { url: string; durationSec?: number | null }) {
  const audioRef = React.useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = React.useState(false);
  const [progress, setProgress] = React.useState(0);

  const toggle = () => {
    const a = audioRef.current;
    if (!a) return;
    if (a.paused) { a.play(); setPlaying(true); }
    else { a.pause(); setPlaying(false); }
  };

  React.useEffect(() => {
    const a = audioRef.current;
    if (!a) return;
    const onTime = () => setProgress(a.duration ? a.currentTime / a.duration : 0);
    const onEnd = () => { setPlaying(false); setProgress(0); };
    a.addEventListener("timeupdate", onTime);
    a.addEventListener("ended", onEnd);
    return () => {
      a.removeEventListener("timeupdate", onTime);
      a.removeEventListener("ended", onEnd);
    };
  }, []);

  return (
    <div className="flex items-center gap-2 rounded-md bg-muted/40 px-2 py-1.5 text-xs">
      <Button size="icon" variant="ghost" className="h-7 w-7 shrink-0" onClick={toggle}>
        {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
      </Button>
      <div className="flex-1 h-1.5 rounded-full bg-muted-foreground/15 relative overflow-hidden">
        <div className={cn("absolute inset-y-0 left-0 bg-primary transition-all")} style={{ width: `${progress * 100}%` }} />
      </div>
      {durationSec ? (
        <span className="font-mono text-[10px] text-muted-foreground shrink-0">
          {Math.floor(durationSec / 60)}:{String(durationSec % 60).padStart(2, "0")}
        </span>
      ) : null}
      <a href={url} target="_blank" rel="noreferrer" className="text-muted-foreground hover:text-foreground" title="Open recording">
        <ExternalLink className="h-3 w-3" />
      </a>
      <audio ref={audioRef} src={url} preload="none" />
    </div>
  );
}
