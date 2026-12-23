"use client";

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Clock, MapPin } from "lucide-react";
import { Badge, Bar, Collapse, Spinner, Stage, Window, type Act, type Theme } from "./kit";
import "./vibesocial-hero-stage.css";

// Modeled on Stageshow's dark-hero gold example (benjitaylor/skills):
// - Depth from stepped neutral surfaces + 1px hairline, never glow/blur.
// - One lit accent (brushed champagne on dark / matte bronze on light).
// - Single morphing status pill (Spinner -> dot crossfade, smooth width ease).
// - Corner bleed on desktop, dedicated 358px compact redesign on mobile.
// - Poster state holds the settled payoff frame for stills and reduced motion.

type SceneState = { open: boolean; matched: boolean };

const initial: SceneState = { open: false, matched: false };
const poster: SceneState = { open: true, matched: true };

async function script(a: Act<SceneState>) {
  await a.wait(900);
  a.mark("arrive");
  a.put({ open: true });
  await a.wait(1350);
  a.mark("matched");
  a.put({ matched: true });
  await a.wait(2200);
  a.put({ open: false });
  await a.wait(700);
  await a.snap({ matched: false });
}

const EXISTING = [
  { key: "existing-real", score: "4.6" },
  { key: "filler-1", score: null },
  { key: "filler-2", score: null },
  { key: "filler-3", score: null },
] as const;

export function VibeSocialHeroStage({
  theme = "dark",
  locale = "vi",
}: {
  theme?: Theme;
  locale?: "vi" | "en";
}) {
  const isEn = locale === "en";
  const title = isEn ? "Places" : "Địa điểm";
  const region = isEn ? "Ho Chi Minh City" : "TP. Hồ Chí Minh";
  const leadName = isEn ? "Okio Coffee" : "Okio Cà Phê";
  const leadArea = isEn ? "District 1" : "Quận 1";
  const leadWhen = isEn ? "Just now" : "Vừa xong";
  const badgePending = isEn ? "Analyzing" : "Phân tích";
  const badgeReady = isEn ? "94% match" : "Hợp gu 94%";
  const badgeVerified = isEn ? "Verified" : "Xác thực";
  const currentTag = isEn ? "Top pick" : "Hợp nhất";
  const oldName = isEn ? "May Tea House" : "Tiệm Trà Mây";
  const oldArea = isEn ? "District 3" : "Quận 3";
  const oldWhen = isEn ? "2h ago" : "2 giờ trước";

  return (
    <Stage<SceneState>
      width={640}
      height={380}
      compact={{ below: 560, width: 358, height: 340 }}
      theme={theme}
      initial={initial}
      poster={poster}
      script={script}
      className="vs-hero"
    >
      {(s, _rect, layout) => (
        <Window
          url="vibesocial.app/places"
          className="vs-win"
          sidebarWidth={136}
          sidebar={layout === "compact" ? undefined : <Side />}
        >
          <div className="vs-body">
            <header className="vs-head">
              <div className="vs-title">{title}</div>
              <span className="vs-region">
                <Bar w={12} h={12} r={3} tone={3} />
                {region}
              </span>
            </header>
            <div className="vs-list">
              <Collapse open={s.open} reveal="drop">
                <PlaceRow
                  lead
                  name={leadName}
                  area={leadArea}
                  when={leadWhen}
                  currentTag={currentTag}
                  current={s.matched}
                  status={
                    <Badge
                      tone={s.matched ? "accent" : "neutral"}
                      className="vs-badge"
                      icon={<Mark ready={s.matched} />}
                    >
                      <Label ready={s.matched} pendingText={badgePending} readyText={badgeReady} />
                    </Badge>
                  }
                  score="4.8"
                />
              </Collapse>
              {EXISTING.map((r, i) =>
                r.score ? (
                  <PlaceRow
                    key={r.key}
                    name={oldName}
                    area={oldArea}
                    when={oldWhen}
                    currentTag={currentTag}
                    current={!(s.open && s.matched)}
                    status={
                      <Badge tone="neutral" className="vs-badge vs-badge--old" icon={<Mark ready />}>
                        {badgeVerified}
                      </Badge>
                    }
                    score={r.score}
                  />
                ) : (
                  <div key={r.key} className="vs-row vs-row--filler">
                    <span className="vs-lines">
                      <Bar w={[164, 132, 180][i - 1]} h={8} r={4} tone={2} />
                      <Bar w={[108, 92, 118][i - 1]} h={7} r={3.5} tone={1} />
                    </span>
                    <Bar w={68} h={18} r={9} tone={1} />
                    <Bar w={26} h={7} r={3.5} tone={1} />
                  </div>
                ),
              )}
            </div>
          </div>
        </Window>
      )}
    </Stage>
  );
}

function Mark({ ready }: { ready: boolean }) {
  return (
    <span className="vs-mark" data-ready={ready || undefined}>
      <Spinner size={8} />
      <i className="vs-dot" />
    </span>
  );
}

function Label({ ready, pendingText, readyText }: { ready: boolean; pendingText: string; readyText: string }) {
  const words = useRef<HTMLSpanElement[]>([]);
  const [w, setW] = useState<number[]>([]);
  useLayoutEffect(() => {
    const measure = () => setW(words.current.map(e => e.offsetWidth));
    measure();
    let cancelled = false;
    if (typeof document !== "undefined" && document.fonts?.ready) {
      void document.fonts.ready.then(() => {
        if (!cancelled) measure();
      });
    }
    return () => {
      cancelled = true;
    };
  }, [pendingText, readyText]);
  const on = ready ? 1 : 0;
  const shrink = w.length === 2 && w[on]! < w[1 - on]!;
  return (
    <span className="vs-label" data-shrink={shrink || undefined} style={w.length ? { width: w[on] } : undefined}>
      {[pendingText, readyText].map((t, i) => (
        <span
          key={i}
          ref={e => {
            if (e) words.current[i] = e;
          }}
          className="vs-word"
          data-on={i === on || undefined}
        >
          {t}
        </span>
      ))}
    </span>
  );
}

function PlaceRow({
  lead,
  name,
  area,
  when,
  currentTag,
  status,
  score,
  current,
}: {
  lead?: boolean;
  name: string;
  area: string;
  when: string;
  currentTag: string;
  status: ReactNode;
  score: string;
  current: boolean;
}) {
  return (
    <div className="vs-row" data-lead={lead || undefined}>
      <span className="vs-lines">
        <span className="vs-name">
          {name}
          <span className="vs-current" data-on={current || undefined}>
            {currentTag}
          </span>
        </span>
        <span className="vs-meta">
          <span className="vs-meta__item">
            <MapPin size={12} strokeWidth={2} />
            {area}
          </span>
          <span className="vs-meta__item vs-when">
            <Clock size={12} strokeWidth={2} />
            {when}
          </span>
        </span>
      </span>
      {status}
      <span className="vs-score">{score}</span>
    </div>
  );
}

function Side() {
  return (
    <nav className="vs-side" aria-hidden="true">
      {[56, 74, 48, 66, 52].map((w, i) => (
        <span key={i} className="vs-nav" data-active={i === 1 || undefined}>
          <Bar w={12} h={12} r={3} tone={i === 1 ? 4 : 2} />
          <Bar w={w} h={6} tone={i === 1 ? 4 : 2} />
        </span>
      ))}
    </nav>
  );
}
