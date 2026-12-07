import React, { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';

const HeroAnimation = lazy(() => import('./HeroAnimation'));

const STAGES = [
  { id: 0, code: '01', label: 'Video Input' },
  { id: 1, code: '02', label: 'Audio Extraction' },
  { id: 2, code: '03', label: 'Transcription' },
  { id: 3, code: '04', label: 'Knowledge Network' },
];

function detectWebGL() {
  try {
    const canvas = document.createElement('canvas');
    return Boolean(
      window.WebGLRenderingContext &&
        (canvas.getContext('webgl2') || canvas.getContext('webgl'))
    );
  } catch {
    return false;
  }
}

function HeroStaticFallback() {
  return (
    <div
      aria-hidden="true"
      className="w-full h-full flex items-center justify-center px-6"
    >
      <div className="flex items-center gap-4 sm:gap-6">
        <div className="w-16 h-11 rounded bg-surface-elevated border border-primary/50 flex items-center justify-center">
          <span
            className="material-symbols-outlined text-[20px] text-on-surface"
            style={{ fontVariationSettings: "'FILL' 1" }}
          >
            play_arrow
          </span>
        </div>
        <div className="flex items-center gap-1">
          {[14, 24, 18, 28, 16, 22].map((h, idx) => (
            <span
              key={idx}
              className="w-1 rounded-full bg-gradient-to-t from-primary to-secondary"
              style={{ height: `${h}px` }}
            />
          ))}
        </div>
        <div className="w-12 h-14 rounded bg-surface border border-border-strong p-2 flex flex-col justify-center gap-1.5">
          <span className="h-1 w-full rounded bg-primary/70" />
          <span className="h-1 w-4/5 rounded bg-on-surface-muted/50" />
          <span className="h-1 w-3/5 rounded bg-on-surface-muted/40" />
        </div>
        <div className="w-12 h-12 rounded-full bg-primary-container/60 border border-secondary/50 flex items-center justify-center text-secondary">
          <span className="material-symbols-outlined text-[20px]">hub</span>
        </div>
      </div>
    </div>
  );
}

export default function HeroSection() {
  const containerRef = useRef(null);
  const [isVisible, setIsVisible] = useState(true);
  const [activeStage, setActiveStage] = useState(0);
  const [viewportMode, setViewportMode] = useState(() => {
    if (typeof window === 'undefined') return 'desktop';
    if (window.innerWidth < 640) return 'mobile';
    if (window.innerWidth < 1024) return 'tablet';
    return 'desktop';
  });
  const [reducedMotion, setReducedMotion] = useState(() => {
    if (typeof window === 'undefined') return false;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });
  const [webglAvailable] = useState(() =>
    typeof window !== 'undefined' ? detectWebGL() : false
  );

  useEffect(() => {
    const onResize = () => {
      if (window.innerWidth < 640) setViewportMode('mobile');
      else if (window.innerWidth < 1024) setViewportMode('tablet');
      else setViewportMode('desktop');
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (e) => setReducedMotion(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return undefined;

    const observer = new IntersectionObserver(
      ([entry]) => {
        setIsVisible(entry.isIntersecting);
      },
      { threshold: 0.05 }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const use3D = webglAvailable && !reducedMotion && viewportMode !== 'mobile';

  return (
    <section
      ref={containerRef}
      aria-label="Elvar Hero"
      className="relative w-full rounded-lg border border-border-subtle bg-[#080B14] overflow-hidden"
    >
      {/* Subtle purple-blue ambient glow */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-24 -left-16 w-72 h-72 rounded-full bg-primary/15 blur-3xl"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-24 -right-12 w-80 h-80 rounded-full bg-secondary/15 blur-3xl"
      />

      <div className="relative z-10 flex flex-col lg:grid lg:grid-cols-12 items-center gap-4 px-5 py-6 sm:px-7 sm:py-7">
        {/* Left Copy Column — Preserves exact Stitch heading & subtitle */}
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.35, ease: 'easeOut' }}
          className="lg:col-span-5 flex flex-col gap-3 w-full"
        >
          <h2 className="font-display text-display-lg-mobile lg:text-display-lg text-on-background text-balance">
            Turn videos into knowledge.
          </h2>
          <p className="font-body text-body-lg text-on-surface-muted max-w-xl text-pretty">
            Upload, understand, summarize and interact with your videos using AI.
          </p>

          {/* Restrained stage pills */}
          <div className="flex flex-wrap items-center gap-1.5 pt-1">
            {STAGES.map((stage) => {
              const isActive = use3D && activeStage === stage.id;
              return (
                <span
                  key={stage.id}
                  className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-sm border font-mono text-mono-sm transition-colors duration-200 ${
                    isActive
                      ? 'bg-primary-container/80 border-primary/50 text-on-primary-container'
                      : 'bg-surface/80 border-border-subtle text-on-surface-muted'
                  }`}
                >
                  <span className="opacity-70">{stage.code}</span>
                  <span>{stage.label}</span>
                </span>
              );
            })}
          </div>
        </motion.div>

        {/* Right 3D Composition Column */}
        <div className="lg:col-span-7 w-full h-40 sm:h-52 lg:h-60 relative">
          {use3D ? (
            <Suspense fallback={<HeroStaticFallback />}>
              <HeroAnimation
                isVisible={isVisible}
                isTablet={viewportMode === 'tablet'}
                onStageChange={setActiveStage}
              />
            </Suspense>
          ) : (
            <HeroStaticFallback />
          )}
        </div>
      </div>
    </section>
  );
}
