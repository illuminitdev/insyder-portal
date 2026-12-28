"use client";

import React, { useMemo, useState } from "react";
import { geoNaturalEarth1, geoPath, geoGraticule10 } from "d3-geo";
import { feature } from "topojson-client";
import type { Topology, GeometryCollection } from "topojson-specification";
import worldAtlas from "world-atlas/countries-110m.json";
import { Maximize2, Minimize2 } from "lucide-react";
import type { MarketAccountViewRow } from "@/lib/api/markets";

type RegionalTotal = {
  region: string;
  count: number;
};

type RegionalMapProps = {
  regionalTotals: RegionalTotal[];
  rows: MarketAccountViewRow[];
  unknownCount: number;
  selectedTerritories: string[];
  maxRegionCount: number;
  onToggleTerritory: (region: string) => void;
  onClearTerritories?: () => void;
  onSelectAccount?: (accountId: string) => void;
};

type CountryMeta = {
  isoNumeric: string;
  lonLat: [number, number];
  label: string;
};

const REGION_META: Record<string, CountryMeta> = {
  US: { isoNumeric: "840", lonLat: [-98.5, 39.8], label: "United States" },
  USA: { isoNumeric: "840", lonLat: [-98.5, 39.8], label: "United States" },
  CA: { isoNumeric: "124", lonLat: [-106.3, 56.1], label: "Canada" },
  MX: { isoNumeric: "484", lonLat: [-102.5, 23.6], label: "Mexico" },
  BR: { isoNumeric: "076", lonLat: [-51.9, -14.2], label: "Brazil" },
  AR: { isoNumeric: "032", lonLat: [-63.6, -38.4], label: "Argentina" },
  CO: { isoNumeric: "170", lonLat: [-74.3, 4.6], label: "Colombia" },
  CL: { isoNumeric: "152", lonLat: [-71.5, -35.7], label: "Chile" },
  UK: { isoNumeric: "826", lonLat: [-2.5, 54.0], label: "United Kingdom" },
  GB: { isoNumeric: "826", lonLat: [-2.5, 54.0], label: "United Kingdom" },
  IE: { isoNumeric: "372", lonLat: [-8.2, 53.4], label: "Ireland" },
  FR: { isoNumeric: "250", lonLat: [2.2, 46.2], label: "France" },
  DE: { isoNumeric: "276", lonLat: [10.4, 51.1], label: "Germany" },
  NL: { isoNumeric: "528", lonLat: [5.3, 52.1], label: "Netherlands" },
  BE: { isoNumeric: "056", lonLat: [4.5, 50.5], label: "Belgium" },
  CH: { isoNumeric: "756", lonLat: [8.2, 46.8], label: "Switzerland" },
  ES: { isoNumeric: "724", lonLat: [-3.7, 40.4], label: "Spain" },
  PT: { isoNumeric: "620", lonLat: [-8.2, 39.4], label: "Portugal" },
  IT: { isoNumeric: "380", lonLat: [12.6, 41.9], label: "Italy" },
  SE: { isoNumeric: "752", lonLat: [18.6, 60.1], label: "Sweden" },
  NO: { isoNumeric: "578", lonLat: [8.5, 60.5], label: "Norway" },
  DK: { isoNumeric: "208", lonLat: [9.5, 56.3], label: "Denmark" },
  FI: { isoNumeric: "246", lonLat: [25.7, 61.9], label: "Finland" },
  PL: { isoNumeric: "616", lonLat: [19.1, 51.9], label: "Poland" },
  AT: { isoNumeric: "040", lonLat: [14.6, 47.5], label: "Austria" },
  AE: { isoNumeric: "784", lonLat: [53.8, 23.4], label: "UAE" },
  SA: { isoNumeric: "682", lonLat: [45.1, 23.9], label: "Saudi Arabia" },
  IL: { isoNumeric: "376", lonLat: [34.9, 31.0], label: "Israel" },
  TR: { isoNumeric: "792", lonLat: [35.2, 38.9], label: "Turkey" },
  ZA: { isoNumeric: "710", lonLat: [22.9, -30.6], label: "South Africa" },
  NG: { isoNumeric: "566", lonLat: [8.7, 9.1], label: "Nigeria" },
  EG: { isoNumeric: "818", lonLat: [30.8, 26.8], label: "Egypt" },
  KE: { isoNumeric: "404", lonLat: [37.9, -0.02], label: "Kenya" },
  IN: { isoNumeric: "356", lonLat: [78.9, 21.8], label: "India" },
  INDIA: { isoNumeric: "356", lonLat: [78.9, 21.8], label: "India" },
  PK: { isoNumeric: "586", lonLat: [69.3, 30.4], label: "Pakistan" },
  BD: { isoNumeric: "050", lonLat: [90.4, 23.7], label: "Bangladesh" },
  LK: { isoNumeric: "144", lonLat: [80.8, 7.9], label: "Sri Lanka" },
  SG: { isoNumeric: "702", lonLat: [103.8, 1.35], label: "Singapore" },
  MY: { isoNumeric: "458", lonLat: [101.9, 4.2], label: "Malaysia" },
  ID: { isoNumeric: "360", lonLat: [113.9, -0.8], label: "Indonesia" },
  TH: { isoNumeric: "764", lonLat: [100.9, 15.9], label: "Thailand" },
  VN: { isoNumeric: "704", lonLat: [108.3, 14.1], label: "Vietnam" },
  PH: { isoNumeric: "608", lonLat: [121.8, 12.9], label: "Philippines" },
  CN: { isoNumeric: "156", lonLat: [104.2, 35.9], label: "China" },
  JP: { isoNumeric: "392", lonLat: [138.3, 36.2], label: "Japan" },
  KR: { isoNumeric: "410", lonLat: [127.8, 35.9], label: "South Korea" },
  AU: { isoNumeric: "036", lonLat: [133.8, -25.3], label: "Australia" },
  NZ: { isoNumeric: "554", lonLat: [174.9, -40.9], label: "New Zealand" },
  APAC: { isoNumeric: "", lonLat: [108.0, 15.0], label: "APAC" },
  EMEA: { isoNumeric: "", lonLat: [18.0, 38.0], label: "EMEA" },
  AMER: { isoNumeric: "", lonLat: [-85.0, 22.0], label: "Americas" },
  LATAM: { isoNumeric: "", lonLat: [-62.0, -14.0], label: "Latin America" },
  EU: { isoNumeric: "", lonLat: [10.0, 50.0], label: "Europe" },
  GLOBAL: { isoNumeric: "", lonLat: [0.0, 20.0], label: "Global" },
};

const WIDTH = 920;
const HEIGHT = 430;

function getSignalColor(row: MarketAccountViewRow): { fill: string; ring: string; label: string } {
  if (row.activeHypothesis || row.growthSignal) {
    return { fill: "#059669", ring: "#A7F3D0", label: "Active signal" };
  }
  if (row.monitored) {
    return { fill: "#0E6B67", ring: "#99F6E4", label: "Monitored" };
  }
  if (row.highFit && row.untouched) {
    return { fill: "#D97706", ring: "#FDE68A", label: "Untouched high-fit" };
  }
  return { fill: "#334155", ring: "#CBD5E1", label: row.highFit ? "High-fit" : "Account" };
}

export function RegionalMap({
  regionalTotals,
  rows,
  unknownCount,
  selectedTerritories,
  maxRegionCount,
  onToggleTerritory,
  onClearTerritories,
  onSelectAccount,
}: RegionalMapProps) {
  const [focusRegion, setFocusRegion] = useState<string | null>(null);
  const [hoveredRow, setHoveredRow] = useState<{ row: MarketAccountViewRow; x: number; y: number } | null>(null);

  const primaryRegion =
    selectedTerritories.length === 1 && selectedTerritories[0] !== "UNKNOWN"
      ? selectedTerritories[0]
      : regionalTotals.length === 1
        ? regionalTotals[0].region
        : null;

  const activeFocus = focusRegion ?? null;

  const handleMapRegionClick = (region: string) => {
    const isAlreadySelected = selectedTerritories.length === 1 && selectedTerritories[0] === region;
    if (!isAlreadySelected) {
      onToggleTerritory(region);
    }
    setFocusRegion(region);
  };

  const { countries, graticulePath, pathGenerator, projection } = useMemo(() => {
    const topo = worldAtlas as unknown as Topology<{
      countries: GeometryCollection<{ name?: string }>;
    }>;
    const fc = feature(topo, topo.objects.countries);
    const allCountries = {
      ...fc,
      features: fc.features.filter((f) => String(f.id) !== "010"),
    };

    const focusMeta = activeFocus ? REGION_META[activeFocus.trim().toUpperCase()] : null;
    const focusFeature = focusMeta?.isoNumeric
      ? allCountries.features.find((f) => String(f.id) === focusMeta.isoNumeric)
      : null;

    const proj = focusFeature
      ? geoNaturalEarth1().fitExtent(
          [
            [60, 36],
            [WIDTH - 60, HEIGHT - 36],
          ],
          focusFeature,
        )
      : geoNaturalEarth1().fitExtent(
          [
            [16, 16],
            [WIDTH - 16, HEIGHT - 16],
          ],
          allCountries,
        );

    const pathGen = geoPath(proj);
    const grat = pathGen(geoGraticule10()) ?? "";
    return {
      countries: allCountries.features,
      graticulePath: grat,
      pathGenerator: pathGen,
      projection: proj,
    };
  }, [activeFocus]);

  const regionByIso = useMemo(() => {
    const map = new Map<string, RegionalTotal>();
    for (const r of regionalTotals) {
      const meta = REGION_META[r.region.trim().toUpperCase()];
      if (meta?.isoNumeric) {
        map.set(meta.isoNumeric, r);
      }
    }
    return map;
  }, [regionalTotals]);

  // In World View: show one clean proportional count bubble per country (no ocean spillover).
  // In Zoomed View (activeFocus): show individual account/signal pins inside the focused country.
  const { signalPins, regionBubbles } = useMemo(() => {
    const bubbles = regionalTotals
      .filter((r) => selectedTerritories.length === 0 || selectedTerritories.includes(r.region))
      .map((r, idx) => {
        const meta = REGION_META[r.region.trim().toUpperCase()];
        const center = meta ? projection(meta.lonLat) : null;
        return {
          region: r.region,
          count: r.count,
          x: center ? center[0] : 80 + (idx % 6) * 120,
          y: center ? center[1] : HEIGHT - 32,
          label: meta?.label ?? r.region,
        };
      });

    if (!activeFocus) {
      return { signalPins: [] as Array<{ row: MarketAccountViewRow; x: number; y: number }>, regionBubbles: bubbles };
    }

    const byRegion = new Map<string, MarketAccountViewRow[]>();
    for (const row of rows) {
      const key = (row.country || "UNKNOWN").trim().toUpperCase();
      if (key !== activeFocus.trim().toUpperCase()) continue;
      const list = byRegion.get(key) ?? [];
      list.push(row);
      byRegion.set(key, list);
    }

    const pins: Array<{ row: MarketAccountViewRow; x: number; y: number }> = [];
    const step = 30;

    byRegion.forEach((group, key) => {
      const meta = REGION_META[key];
      const center = meta ? projection(meta.lonLat) : null;
      const baseX = center ? center[0] : WIDTH / 2;
      const baseY = center ? center[1] : HEIGHT / 2;

      group.forEach((row, idx) => {
        if (group.length === 1) {
          pins.push({ row, x: baseX, y: baseY });
          return;
        }
        const angle = idx * 2.39996;
        const dist = step * Math.sqrt(idx + 0.5);
        pins.push({
          row,
          x: Math.max(40, Math.min(WIDTH - 40, baseX + Math.cos(angle) * dist)),
          y: Math.max(36, Math.min(HEIGHT - 36, baseY + Math.sin(angle) * dist)),
        });
      });
    });

    return { signalPins: pins, regionBubbles: [] as typeof bubbles };
  }, [rows, regionalTotals, selectedTerritories, projection, activeFocus]);

  return (
    <div className="space-y-3">
      <div className="relative overflow-hidden rounded-xl border border-[var(--line)] bg-[#EAF1F6]">
        {/* Zoom / Focus control */}
        {(activeFocus || (primaryRegion && REGION_META[primaryRegion.trim().toUpperCase()]?.isoNumeric)) ? (
          <button
            type="button"
            onClick={() => setFocusRegion(activeFocus ? null : primaryRegion)}
            className="absolute right-3 top-3 z-10 inline-flex items-center gap-1.5 rounded-lg border border-[var(--line)] bg-white/95 px-2.5 py-1.5 text-xs font-medium text-[var(--foreground)] shadow-sm transition hover:bg-white"
          >
            {activeFocus ? (
              <>
                <Minimize2 size={13} /> World View
              </>
            ) : (
              <>
                <Maximize2 size={13} /> Zoom to {primaryRegion}
              </>
            )}
          </button>
        ) : null}

        <svg
          viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
          className="h-auto w-full min-w-[560px]"
          role="img"
          aria-label="World regional market intelligence map"
        >
          <rect width={WIDTH} height={HEIGHT} fill="#EAF1F6" />
          <path d={graticulePath} fill="none" stroke="#D7E2EC" strokeWidth={0.6} />

          {/* Country Polygons */}
          <g>
            {countries.map((geo, i) => {
              const iso = String(geo.id ?? "");
              const activeRegion = regionByIso.get(iso);
              const isSelected = activeRegion ? selectedTerritories.includes(activeRegion.region) : false;
              const d = pathGenerator(geo) ?? "";
              if (!d) return null;

              const ratio = activeRegion ? Math.min(1, Math.max(0.15, activeRegion.count / Math.max(1, maxRegionCount))) : 0;
              const shadedFill = activeRegion
                ? `rgba(14, 107, 103, ${(0.18 + ratio * 0.45).toFixed(2)})`
                : "#FFFFFF";

              return (
                <path
                  key={iso || i}
                  d={d}
                  fill={isSelected ? "#0E6B67" : shadedFill}
                  stroke={isSelected ? "#0D1B2A" : activeRegion ? "#0E6B67" : "#CBD5E1"}
                  strokeWidth={isSelected ? 1.5 : activeRegion ? 1.1 : 0.6}
                  className={activeRegion ? "cursor-pointer transition-colors hover:fill-[#CDE4E1]" : undefined}
                  tabIndex={activeRegion ? 0 : undefined}
                  role={activeRegion ? "button" : undefined}
                  aria-label={activeRegion ? `Filter by ${activeRegion.region} (${activeRegion.count} accounts)` : undefined}
                  onClick={activeRegion ? () => handleMapRegionClick(activeRegion.region) : undefined}
                  onKeyDown={
                    activeRegion
                      ? (e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            handleMapRegionClick(activeRegion.region);
                          }
                        }
                      : undefined
                  }
                />
              );
            })}
          </g>

          {/* Country count bubbles in World View */}
          {regionBubbles.map((c) => {
            const selected = selectedTerritories.includes(c.region);
            return (
              <g
                key={`bubble-${c.region}`}
                transform={`translate(${c.x}, ${c.y})`}
                tabIndex={0}
                role="button"
                aria-label={`${c.label} (${c.region}): ${c.count} accounts — press Enter to filter`}
                onClick={() => handleMapRegionClick(c.region)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    handleMapRegionClick(c.region);
                  }
                }}
                style={{ cursor: "pointer" }}
              >
                <title>
                  {c.label} ({c.region}): {c.count} accounts — click to filter
                </title>
                <circle r={17} fill={selected ? "#0E6B67" : "#0F172A"} fillOpacity={0.16} />
                <circle
                  r={12}
                  fill={selected ? "#0E6B67" : "#0F172A"}
                  stroke="#FFFFFF"
                  strokeWidth={2}
                />
                <text y={4} textAnchor="middle" fontSize="10.5" fontWeight="700" fill="#FFFFFF">
                  {c.count}
                </text>
              </g>
            );
          })}

          {/* Individual Signal / Account Pins (shown in Zoomed View) */}
          {signalPins.map(({ row, x, y }) => {
            const style = getSignalColor(row);
            const isHovered = hoveredRow?.row.accountId === row.accountId;

            return (
              <g
                key={row.accountId}
                transform={`translate(${x}, ${y})`}
                style={{ cursor: "pointer" }}
                onMouseEnter={() => setHoveredRow({ row, x, y })}
                onMouseLeave={() => setHoveredRow(null)}
                onClick={() => onSelectAccount?.(row.accountId)}
                role="button"
                tabIndex={0}
                aria-label={`${row.name} (${style.label})`}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onSelectAccount?.(row.accountId);
                  }
                }}
              >
                <circle r={isHovered ? 12 : 9} fill={style.ring} fillOpacity={0.7} />
                <circle
                  r={isHovered ? 6.5 : 5}
                  fill={style.fill}
                  stroke="#FFFFFF"
                  strokeWidth={1.8}
                />
                {activeFocus && (
                  <text
                    y={16}
                    textAnchor="middle"
                    fontSize="9.5"
                    fontWeight="600"
                    fill="#0D1B2A"
                    style={{ paintOrder: "stroke", stroke: "#FFFFFF", strokeWidth: 3 }}
                  >
                    {row.name.length > 20 ? `${row.name.slice(0, 19)}…` : row.name}
                  </text>
                )}
              </g>
            );
          })}
        </svg>

        {/* Floating Tooltip for Hovered Signal */}
        {hoveredRow && (
          <div
            className="pointer-events-none absolute z-20 w-60 rounded-lg border border-[var(--line)] bg-white p-2.5 text-xs shadow-lg"
            style={{
              left: `${Math.min(72, Math.max(4, (hoveredRow.x / WIDTH) * 100))}%`,
              top: `${Math.min(68, Math.max(6, (hoveredRow.y / HEIGHT) * 100))}%`,
              transform: "translate(10px, -10px)",
            }}
          >
            <div className="font-semibold text-[var(--foreground)]">{hoveredRow.row.name}</div>
            <div className="text-[11px] text-[var(--muted)]">
              {[hoveredRow.row.country, hoveredRow.row.industry, hoveredRow.row.sizeBand]
                .filter(Boolean)
                .join(" · ")}
            </div>
            <div className="mt-1 flex flex-wrap gap-1">
              <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700">
                {getSignalColor(hoveredRow.row).label}
              </span>
              {hoveredRow.row.growthSignal && (
                <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                  {hoveredRow.row.growthSignal}
                </span>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Legend + Clickable Region Chips */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {onClearTerritories && (
            <button
              type="button"
              onClick={() => {
                setFocusRegion(null);
                onClearTerritories();
              }}
              className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                selectedTerritories.length === 0
                  ? "border-[#0E6B67] bg-[#0E6B67] text-white"
                  : "border-[var(--line)] bg-white text-[var(--foreground)] hover:border-[#0E6B67]"
              }`}
            >
              <span>All Regions</span>
              <span
                className={`rounded-full px-1.5 py-0.5 text-[11px] font-bold ${
                  selectedTerritories.length === 0 ? "bg-white/20 text-white" : "bg-[#f1f5f9] text-[#0D1B2A]"
                }`}
              >
                {regionalTotals.reduce((s, r) => s + r.count, 0) + unknownCount}
              </span>
            </button>
          )}
          {regionalTotals.map((r) => {
            const selected = selectedTerritories.includes(r.region);
            const meta = REGION_META[r.region.trim().toUpperCase()];
            return (
              <button
                key={r.region}
                type="button"
                onClick={() => onToggleTerritory(r.region)}
                className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                  selected
                    ? "border-[#0E6B67] bg-[#0E6B67] text-white"
                    : "border-[var(--line)] bg-white text-[var(--foreground)] hover:border-[#0E6B67]"
                }`}
              >
                <span>{meta ? `${meta.label} (${r.region})` : r.region}</span>
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[11px] font-bold ${
                    selected ? "bg-white/20 text-white" : "bg-[#f1f5f9] text-[#0D1B2A]"
                  }`}
                >
                  {r.count}
                </span>
              </button>
            );
          })}
          {unknownCount > 0 ? (
            <button
              type="button"
              onClick={() => onToggleTerritory("UNKNOWN")}
              className={`inline-flex items-center gap-2 rounded-lg border border-dashed px-3 py-1.5 text-xs font-medium transition ${
                selectedTerritories.includes("UNKNOWN")
                  ? "border-[#0E6B67] bg-[#0E6B67] text-white"
                  : "border-[var(--line)] bg-[var(--chip-bg)]/40 text-[var(--foreground)] hover:border-[#0E6B67]"
              }`}
            >
              <span>Unknown location</span>
              <span className="rounded-full bg-white/70 px-1.5 py-0.5 text-[11px] font-bold text-[#0D1B2A]">
                {unknownCount}
              </span>
            </button>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-3 text-[11px] text-[var(--muted)]">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-[#059669]" /> Active signal
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-[#0E6B67]" /> Monitored
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-[#D97706]" /> Untouched high-fit
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-[#334155]" /> Other ({rows.length} plotted)
          </span>
        </div>
      </div>
    </div>
  );
}
