import React from "react";

interface ViewfinderReticlesProps {
  label?: string;
}

/** Subtle non-blocking optical corner reticles giving media viewports a crisp vision-studio signature. */
export const ViewfinderReticles: React.FC<ViewfinderReticlesProps> = ({ label }) => (
  <div className="pointer-events-none absolute inset-0 z-10 overflow-hidden">
    <span className="absolute left-3 top-3 h-3 w-3 rounded-tl-sm border-l-2 border-t-2 border-white/30" />
    <span className="absolute right-3 top-3 h-3 w-3 rounded-tr-sm border-r-2 border-t-2 border-white/30" />
    <span className="absolute bottom-3 left-3 h-3 w-3 rounded-bl-sm border-b-2 border-l-2 border-white/30" />
    <span className="absolute bottom-3 right-3 h-3 w-3 rounded-br-sm border-b-2 border-r-2 border-white/30" />
    {label && (
      <span className="glass-pill-dark absolute left-6 top-2.5 rounded-full px-2.5 py-0.5 font-mono text-[9px] uppercase tracking-wider text-slate-200">
        {label}
      </span>
    )}
  </div>
);
