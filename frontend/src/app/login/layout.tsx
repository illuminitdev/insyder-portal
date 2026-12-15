import React from "react";
import { Building2, ChartNoAxesCombined, CircleCheck, Users } from "lucide-react";
import { InsyderMark, InsyderTile } from "@/components/common/InsyderLogo";

/** The three cards around the centre: companies found, the team, verified leads. */
const NODES = [
  { Icon: Building2, x: 28, y: 106 },
  { Icon: Users, x: 194, y: 8 },
  { Icon: CircleCheck, x: 360, y: 106 },
];

/** Dashed connectors, drawn in the direction the dashes travel, each with its arrowhead. */
const CONNECTORS = [
  { x1: 86, y1: 132, x2: 154, y2: 132, arrow: "80,129 86,132 80,135" },
  { x1: 220, y1: 66, x2: 220, y2: 94, arrow: "217,60 220,66 223,60" },
  { x1: 286, y1: 132, x2: 354, y2: 132, arrow: "354,129 360,132 354,135" },
];

/** Companies and the team feed the centre, verified leads come out. Motion is in globals.css (auth-diagram__*). */
function SignalRadarDiagram() {
  return (
    <svg className="auth-diagram" viewBox="0 0 440 250" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden>
      <defs>
        <filter id="nodeCardShadow" x="-25%" y="-25%" width="150%" height="150%">
          <feDropShadow dx="0" dy="3" stdDeviation="5" floodColor="#0E6B67" floodOpacity="0.04" />
          <feDropShadow dx="0" dy="1" stdDeviation="2" floodColor="#000000" floodOpacity="0.03" />
        </filter>
        <radialGradient id="centerGrad" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#D5ECE7" />
          <stop offset="65%" stopColor="#BFDDD7" />
          <stop offset="100%" stopColor="#7FD3CB" />
        </radialGradient>
      </defs>

      {/* Rings, with two signal waves spreading out from the centre */}
      <circle cx="220" cy="132" r="95" fill="#EEF7F5" opacity="0.6" />
      <circle cx="220" cy="132" r="66" fill="#EEF7F5" stroke="#A9DCD5" strokeWidth="1.2" opacity="0.75" />
      <circle className="auth-diagram__wave" cx="220" cy="132" r="42" stroke="#5FBFB5" strokeWidth="1.2" />
      <circle className="auth-diagram__wave auth-diagram__wave--late" cx="220" cy="132" r="42" stroke="#5FBFB5" strokeWidth="1.2" />
      <circle cx="220" cy="132" r="42" fill="url(#centerGrad)" stroke="#5FBFB5" strokeWidth="1.2" />

      {CONNECTORS.map((c) => (
        <g key={c.arrow}>
          <polygon points={c.arrow} fill="#8FA2B5" />
          <line
            className="auth-diagram__flow"
            x1={c.x1}
            y1={c.y1}
            x2={c.x2}
            y2={c.y2}
            stroke="#8FA2B5"
            strokeWidth="1.5"
            strokeDasharray="4 4"
            strokeLinecap="round"
          />
        </g>
      ))}

      <ChartNoAxesCombined className="auth-diagram__chart" x={198} y={110} size={44} color="#0E6B67" strokeWidth={2.2} />

      {NODES.map(({ Icon, x, y }, i) => (
        <g key={x} className="auth-diagram__node" style={{ animationDelay: `${i * -1.4}s` }}>
          <rect x={x} y={y} width="52" height="52" rx="16" fill="#ffffff" stroke="#DCEDEA" strokeWidth="1.2" filter="url(#nodeCardShadow)" />
          <Icon x={x + 14} y={y + 14} size={24} color="#111827" strokeWidth={1.8} />
        </g>
      ))}
    </svg>
  );
}

/**
 * Sign-in shell:
 * - Left side: Logo centered above the white card, soft decorative corner auras (top-left & bottom-left)
 * - Right side: Value proposition showcase with the animated diagram, over a large faint Insyder mark
 */
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="auth-shell">
      <div className="auth-stage">
        {/* Left column / Form section */}
        <section className="auth-shell__form">
          <span className="auth-corner-blob auth-corner-blob--tl" aria-hidden />
          <span className="auth-corner-blob auth-corner-blob--bl" aria-hidden />
          <div className="auth-panel-wrapper">
            <div className="auth-shell__brand">
              <InsyderTile size={36} radius={10} />
              <span className="auth-shell__name">insyder</span>
            </div>
            <div className="auth-panel">
              {children}
            </div>
            <p className="auth-shell__legal">© {new Date().getFullYear()} Insyder</p>
          </div>
        </section>

        {/* Right column / Value proposition showcase */}
        <aside className="auth-visual" aria-hidden>
          <span className="auth-visual__corner-blob" aria-hidden />
          <span className="auth-visual__watermark" aria-hidden>
            <InsyderMark />
          </span>
          <div className="auth-visual__showcase">
            <h2 className="auth-visual__hero-title">
              Turn live buying signals<br />
              into <span className="auth-visual__hero-highlight">closed pipeline</span>
            </h2>
            <p className="auth-visual__hero-desc">
              Spot high-intent companies with verified web evidence and connect them straight to your sales team.
            </p>
            <div className="auth-visual__diagram">
              <SignalRadarDiagram />
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
