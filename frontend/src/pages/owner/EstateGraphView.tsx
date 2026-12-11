import { useMemo, useState } from "react";
import { useI18n } from "../../i18n";
import type { OwnerEstateResponse } from "../../types";

interface Props {
  data: OwnerEstateResponse;
  onSelectAsset: (assetId: number) => void;
}

type HoverTarget =
  | { kind: "holder"; id: number }
  | { kind: "asset"; id: number }
  | { kind: "recipient"; id: number | "unassigned" }
  | null;

interface HolderNode {
  person_id: number;
  name: string;
  assetCount: number;
}

interface RecipientNode {
  id: number | "unassigned";
  name: string;
  nominationCount: number;
  claimantCount: number;
}

interface LeftEdge {
  key: string;
  holderId: number;
  assetId: number;
  sharePct: number | null;
}

interface RightEdge {
  key: string;
  assetId: number;
  recipientId: number | "unassigned";
  nominationPct: number | null;
  hasClaimantAccess: boolean;
  isMinor: boolean;
  label: string;
}

const NODE_H = 68;
const NODE_GAP = 18;
const TOP_PAD = 46;
const BOTTOM_PAD = 28;

const COL_LEFT_X = 16;
const COL_LEFT_W = 196;
const COL_MID_X = 304;
const COL_MID_W = 276;
const COL_RIGHT_X = 768;
const COL_RIGHT_W = 216;
const SVG_W = 1000;

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function cubicPath(x1: number, y1: number, x2: number, y2: number): string {
  const dx = (x2 - x1) * 0.45;
  return `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
}

export function EstateGraphView({ data, onSelectAsset }: Props) {
  const { t, label, badge } = useI18n();
  const [hovered, setHovered] = useState<HoverTarget>(null);
  const [pinned, setPinned] = useState<HoverTarget>(null);
  const activeFocus = pinned ?? hovered;

  const togglePin = (target: NonNullable<HoverTarget>) => {
    setPinned((curr) =>
      curr && curr.kind === target.kind && curr.id === target.id ? null : target
    );
  };

  const { holders, recipients, leftEdges, rightEdges } = useMemo(() => {
    const peopleById = new Map(data.people.map((p) => [p.person_id, p]));
    const ownerPersonId = data.estate?.owner_person_id ?? null;

    const holderMap = new Map<number, HolderNode>();
    const lEdges: LeftEdge[] = [];

    for (const asset of data.assets) {
      const shares = data.ownership_shares.filter((o) => o.asset_id === asset.asset_id);
      if (shares.length > 0) {
        for (const s of shares) {
          const name = s.display_name || s.person_name || peopleById.get(s.person_id)?.display_name || t("common.personNumber", { id: s.person_id });
          const existing = holderMap.get(s.person_id);
          holderMap.set(s.person_id, {
            person_id: s.person_id,
            name,
            assetCount: (existing?.assetCount ?? 0) + 1,
          });
          lEdges.push({
            key: `L-${s.person_id}-${asset.asset_id}`,
            holderId: s.person_id,
            assetId: asset.asset_id,
            sharePct: Number(s.ownership_share),
          });
        }
      } else if (ownerPersonId !== null) {
        const name = peopleById.get(ownerPersonId)?.display_name || t("graph.assetOwner");
        const existing = holderMap.get(ownerPersonId);
        holderMap.set(ownerPersonId, {
          person_id: ownerPersonId,
          name,
          assetCount: (existing?.assetCount ?? 0) + 1,
        });
        lEdges.push({
          key: `L-${ownerPersonId}-${asset.asset_id}`,
          holderId: ownerPersonId,
          assetId: asset.asset_id,
          sharePct: null,
        });
      }
    }

    const recipientMap = new Map<number | "unassigned", RecipientNode>();
    const rEdges: RightEdge[] = [];

    for (const asset of data.assets) {
      const noms = data.nominations.filter((n) => n.asset_id === asset.asset_id);
      const desigs = data.designations.filter((d) => d.asset_id === asset.asset_id);

      const personIds = new Set<number>([
        ...noms.map((n) => n.nominee_person_id),
        ...desigs.map((d) => d.claimant_person_id),
      ]);

      if (personIds.size === 0) {
        const existing = recipientMap.get("unassigned");
        recipientMap.set("unassigned", {
          id: "unassigned",
          name: t("graph.unassigned"),
          nominationCount: 0,
          claimantCount: (existing?.claimantCount ?? 0) + 1,
        });
        rEdges.push({
          key: `R-${asset.asset_id}-unassigned`,
          assetId: asset.asset_id,
          recipientId: "unassigned",
          nominationPct: null,
          hasClaimantAccess: false,
          isMinor: false,
          label: t("graph.noneAssigned"),
        });
        continue;
      }

      for (const pid of personIds) {
        const nom = noms.find((n) => n.nominee_person_id === pid);
        const desig = desigs.find((d) => d.claimant_person_id === pid);
        const name =
          nom?.nominee_name ||
          desig?.claimant_name ||
          peopleById.get(pid)?.display_name ||
          t("common.personNumber", { id: pid });

        const existing = recipientMap.get(pid);
        recipientMap.set(pid, {
          id: pid,
          name,
          nominationCount: (existing?.nominationCount ?? 0) + (nom ? 1 : 0),
          claimantCount: (existing?.claimantCount ?? 0) + (desig ? 1 : 0),
        });

        const pct = nom ? Number(nom.allocation_pct) : null;
        const hasClaimantAccess = Boolean(desig);
        let edgeLabel = "";
        if (pct !== null && hasClaimantAccess) {
          edgeLabel = t("graph.pctClaimant", { pct });
        } else if (pct !== null) {
          edgeLabel = t("graph.pctNominee", { pct });
        } else {
          edgeLabel = label(desig?.claim_route || "claimant_designation");
        }

        rEdges.push({
          key: `R-${asset.asset_id}-${pid}`,
          assetId: asset.asset_id,
          recipientId: pid,
          nominationPct: pct,
          hasClaimantAccess,
          isMinor: Boolean(nom?.is_minor),
          label: edgeLabel,
        });
      }
    }

    const sortedRecipients = Array.from(recipientMap.values()).sort((a, b) => {
      if (a.id === "unassigned") return 1;
      if (b.id === "unassigned") return -1;
      return a.name.localeCompare(b.name);
    });

    return {
      holders: Array.from(holderMap.values()),
      recipients: sortedRecipients,
      leftEdges: lEdges,
      rightEdges: rEdges,
    };
  }, [data, t, label]);

  const maxRows = Math.max(holders.length, data.assets.length, recipients.length, 1);
  const contentH = maxRows * NODE_H + (maxRows - 1) * NODE_GAP;
  const svgH = TOP_PAD + contentH + BOTTOM_PAD;

  const yForIndex = (index: number, total: number) => {
    const colH = total * NODE_H + Math.max(0, total - 1) * NODE_GAP;
    const startY = TOP_PAD + (contentH - colH) / 2;
    return startY + index * (NODE_H + NODE_GAP);
  };

  const holderY = new Map(holders.map((h, i) => [h.person_id, yForIndex(i, holders.length)]));
  const assetY = new Map(data.assets.map((a, i) => [a.asset_id, yForIndex(i, data.assets.length)]));
  const recipientY = new Map(recipients.map((r, i) => [r.id, yForIndex(i, recipients.length)]));

  const isAssetHighlighted = (assetId: number): boolean => {
    if (!activeFocus) return true;
    if (activeFocus.kind === "asset") return activeFocus.id === assetId;
    if (activeFocus.kind === "holder") {
      return leftEdges.some((e) => e.holderId === activeFocus.id && e.assetId === assetId);
    }
    return rightEdges.some((e) => e.recipientId === activeFocus.id && e.assetId === assetId);
  };

  const isHolderHighlighted = (holderId: number): boolean => {
    if (!activeFocus) return true;
    if (activeFocus.kind === "holder") return activeFocus.id === holderId;
    if (activeFocus.kind === "asset") {
      return leftEdges.some((e) => e.holderId === holderId && e.assetId === activeFocus.id);
    }
    const linkedAssets = new Set(
      rightEdges.filter((e) => e.recipientId === activeFocus.id).map((e) => e.assetId)
    );
    return leftEdges.some((e) => e.holderId === holderId && linkedAssets.has(e.assetId));
  };

  const isRecipientHighlighted = (recipientId: number | "unassigned"): boolean => {
    if (!activeFocus) return true;
    if (activeFocus.kind === "recipient") return activeFocus.id === recipientId;
    if (activeFocus.kind === "asset") {
      return rightEdges.some((e) => e.recipientId === recipientId && e.assetId === activeFocus.id);
    }
    const linkedAssets = new Set(
      leftEdges.filter((e) => e.holderId === activeFocus.id).map((e) => e.assetId)
    );
    return rightEdges.some((e) => e.recipientId === recipientId && linkedAssets.has(e.assetId));
  };

  const isLeftEdgeHighlighted = (e: LeftEdge): boolean => {
    if (!activeFocus) return true;
    if (activeFocus.kind === "holder") return e.holderId === activeFocus.id;
    if (activeFocus.kind === "asset") return e.assetId === activeFocus.id;
    return rightEdges.some((r) => r.recipientId === activeFocus.id && r.assetId === e.assetId);
  };

  const isRightEdgeHighlighted = (e: RightEdge): boolean => {
    if (!activeFocus) return true;
    if (activeFocus.kind === "recipient") return e.recipientId === activeFocus.id;
    if (activeFocus.kind === "asset") return e.assetId === activeFocus.id;
    return leftEdges.some((l) => l.holderId === activeFocus.id && l.assetId === e.assetId);
  };

  const pinnedSummary = useMemo(() => {
    if (!pinned) return null;
    if (pinned.kind === "holder") {
      const h = holders.find((x) => x.person_id === pinned.id);
      if (!h) return null;
      return h.assetCount === 1
        ? t("graph.pinnedHolderOne", { name: h.name, count: h.assetCount })
        : t("graph.pinnedHolderMany", { name: h.name, count: h.assetCount });
    }
    if (pinned.kind === "recipient") {
      const r = recipients.find((x) => x.id === pinned.id);
      if (!r) return null;
      if (r.id === "unassigned") {
        return r.claimantCount === 1
          ? t("graph.pinnedUnassignedOne", { count: r.claimantCount })
          : t("graph.pinnedUnassignedMany", { count: r.claimantCount });
      }
      const nomEdges = rightEdges.filter((e) => e.recipientId === r.id && e.nominationPct !== null);
      const avgPct = nomEdges.length
        ? Math.round(nomEdges.reduce((s, e) => s + (e.nominationPct ?? 0), 0) / nomEdges.length)
        : null;
      return t("graph.pinnedRecipient", {
        name: r.name,
        nom: r.nominationCount,
        avg: avgPct !== null ? t("graph.avgShare", { pct: avgPct }) : "",
        claim: r.claimantCount,
      });
    }
    return null;
  }, [pinned, holders, recipients, rightEdges, t]);

  return (
    <div className="card-ledger overflow-hidden">
      <div className="px-5 py-3 bg-[#F8F8F9] border-b border-[#E4E4E7] flex flex-wrap items-center justify-between gap-3 text-[11px] text-[#52525B]">
        <div className="flex flex-wrap items-center gap-4">
          <span className="inline-flex items-center gap-2">
            <span className="inline-block w-6 border-t-2 border-[#09090B]" />
            {t("graph.legendSolid")}
          </span>
          <span className="inline-flex items-center gap-2">
            <span className="inline-block w-6 border-t-2 border-dashed border-[#71717A]" />
            {t("graph.legendDashed")}
          </span>
        </div>
        <span className="font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
          {t("graph.hint")}
        </span>
      </div>

      {pinnedSummary && (
        <div className="px-5 py-2.5 bg-white border-b border-[#E4E4E7] flex items-center justify-between gap-3 text-xs">
          <span className="font-medium text-[#09090B]">{t("graph.pinned", { summary: pinnedSummary })}</span>
          <button type="button" onClick={() => setPinned(null)} className="font-mono text-[11px] underline text-[#52525B] hover:text-[#09090B]">
            {t("graph.clearPin")}
          </button>
        </div>
      )}

      <div className="overflow-x-auto bg-white p-4">
        <svg
          viewBox={`0 0 ${SVG_W} ${svgH}`}
          className="w-full min-w-[780px] h-auto select-none"
          role="img"
          aria-label={t("graph.ariaLabel")}
        >
          <text x={COL_LEFT_X} y={24} className="fill-[#71717A] text-[10px] font-mono uppercase tracking-wider">
            {t("graph.colHolders", { count: holders.length })}
          </text>
          <text x={COL_MID_X} y={24} className="fill-[#71717A] text-[10px] font-mono uppercase tracking-wider">
            {t("graph.colAssets", { count: data.assets.length })}
          </text>
          <text x={COL_RIGHT_X} y={24} className="fill-[#71717A] text-[10px] font-mono uppercase tracking-wider">
            {t("graph.colRecipients", { count: recipients.filter((r) => r.id !== "unassigned").length })}
          </text>

          {leftEdges.map((edge) => {
            const y1 = (holderY.get(edge.holderId) ?? 0) + NODE_H / 2;
            const y2 = (assetY.get(edge.assetId) ?? 0) + NODE_H / 2;
            const x1 = COL_LEFT_X + COL_LEFT_W;
            const x2 = COL_MID_X;
            const active = isLeftEdgeHighlighted(edge);
            const midX = (x1 + x2) / 2;
            const midY = (y1 + y2) / 2;

            return (
              <g key={edge.key} style={{ opacity: active ? 1 : 0.14, transition: "opacity 150ms" }}>
                <path
                  d={cubicPath(x1, y1, x2, y2)}
                  fill="none"
                  stroke={active && activeFocus ? "#09090B" : "#A1A1AA"}
                  strokeWidth={active && activeFocus ? 1.75 : 1.25}
                />
                {edge.sharePct !== null && (
                  <g transform={`translate(${midX}, ${midY})`}>
                    <rect x={-22} y={-9} width={44} height={18} rx={2} fill="#FFFFFF" stroke="#E4E4E7" />
                    <text
                      textAnchor="middle"
                      dominantBaseline="central"
                      className="fill-[#52525B] text-[10px] font-mono"
                    >
                      {edge.sharePct}%
                    </text>
                  </g>
                )}
              </g>
            );
          })}

          {rightEdges.map((edge) => {
            const y1 = (assetY.get(edge.assetId) ?? 0) + NODE_H / 2;
            const y2 = (recipientY.get(edge.recipientId) ?? 0) + NODE_H / 2;
            const x1 = COL_MID_X + COL_MID_W;
            const x2 = COL_RIGHT_X;
            const active = isRightEdgeHighlighted(edge);
            const isSolid = edge.nominationPct !== null && edge.hasClaimantAccess;
            const midX = (x1 + x2) / 2;
            const midY = (y1 + y2) / 2;
            const pillW = Math.max(82, edge.label.length * 7 + 18);

            return (
              <g key={edge.key} style={{ opacity: active ? 1 : 0.14, transition: "opacity 150ms" }}>
                <path
                  d={cubicPath(x1, y1, x2, y2)}
                  fill="none"
                  stroke={edge.recipientId === "unassigned" ? "#A1A1AA" : isSolid ? "#09090B" : "#52525B"}
                  strokeWidth={isSolid ? 1.85 : 1.35}
                  strokeDasharray={isSolid ? undefined : "5 4"}
                />
                <g transform={`translate(${midX}, ${midY})`}>
                  <rect
                    x={-pillW / 2}
                    y={-10}
                    width={pillW}
                    height={20}
                    rx={2}
                    fill={isSolid ? "#09090B" : "#FFFFFF"}
                    stroke={isSolid ? "#09090B" : "#D4D4D8"}
                  />
                  <text
                    textAnchor="middle"
                    dominantBaseline="central"
                    className={`text-[10px] font-mono ${isSolid ? "fill-white" : "fill-[#52525B]"}`}
                  >
                    {edge.label}
                  </text>
                </g>
              </g>
            );
          })}

          {holders.map((holder) => {
            const y = holderY.get(holder.person_id) ?? 0;
            const active = isHolderHighlighted(holder.person_id);
            const isHovered = activeFocus?.kind === "holder" && activeFocus.id === holder.person_id;

            return (
              <g
                key={holder.person_id}
                transform={`translate(${COL_LEFT_X}, ${y})`}
                style={{ opacity: active ? 1 : 0.2, transition: "opacity 150ms", cursor: "pointer" }}
                onMouseEnter={() => setHovered({ kind: "holder", id: holder.person_id })}
                onMouseLeave={() => setHovered(null)}
                onClick={() => togglePin({ kind: "holder", id: holder.person_id })}
              >
                <rect
                  width={COL_LEFT_W}
                  height={NODE_H}
                  rx={2}
                  fill={isHovered ? "#F8F8F9" : "#FFFFFF"}
                  stroke={isHovered ? "#09090B" : "#D4D4D8"}
                  strokeWidth={isHovered ? 1.5 : 1}
                />
                <text x={14} y={27} className="fill-[#09090B] text-[13px] font-semibold">
                  {truncate(holder.name, 22)}
                </text>
                <text x={14} y={47} className="fill-[#71717A] text-[11px] font-mono">
                  {holder.assetCount === 1
                    ? t("graph.holderCountOne", { count: holder.assetCount })
                    : t("graph.holderCountMany", { count: holder.assetCount })}
                </text>
              </g>
            );
          })}

          {data.assets.map((asset) => {
            const y = assetY.get(asset.asset_id) ?? 0;
            const active = isAssetHighlighted(asset.asset_id);
            const isHovered = hovered?.kind === "asset" && hovered.id === asset.asset_id;
            const isReady =
              asset.has_claimant &&
              asset.has_documents &&
              asset.documentation_status === "READY" &&
              !asset.missing_nomination_detail &&
              !asset.missing_checklist;

            return (
              <g
                key={asset.asset_id}
                transform={`translate(${COL_MID_X}, ${y})`}
                style={{ opacity: active ? 1 : 0.2, transition: "opacity 150ms", cursor: "pointer" }}
                onMouseEnter={() => setHovered({ kind: "asset", id: asset.asset_id })}
                onMouseLeave={() => setHovered(null)}
                onClick={() => onSelectAsset(asset.asset_id)}
              >
                <rect
                  width={COL_MID_W}
                  height={NODE_H}
                  rx={2}
                  fill={isHovered ? "#F8F8F9" : "#FFFFFF"}
                  stroke="#09090B"
                  strokeWidth={isHovered ? 2 : 1.1}
                />
                <text x={14} y={24} className="fill-[#09090B] text-[13px] font-semibold">
                  {truncate(asset.institution_name || t("common.assetNumber", { id: asset.asset_id }), 22)}
                </text>
                <text x={14} y={42} className="fill-[#52525B] text-[11px] font-mono">
                  #{asset.asset_id} · {label(asset.asset_type)}
                </text>
                <text x={14} y={58} className="fill-[#71717A] text-[10px] font-mono">
                  {asset.account_mask}
                </text>
                <g transform={`translate(${COL_MID_W - 68}, 14)`}>
                  <rect
                    width={58}
                    height={18}
                    rx={2}
                    fill={isReady ? "#09090B" : "#F4F4F5"}
                    stroke={isReady ? "#09090B" : "#D4D4D8"}
                  />
                  <text
                    x={29}
                    y={9}
                    textAnchor="middle"
                    dominantBaseline="central"
                    className={`text-[9px] font-mono uppercase ${isReady ? "fill-white" : "fill-[#52525B]"}`}
                  >
                    {badge(isReady ? "READY" : "PENDING")}
                  </text>
                </g>
              </g>
            );
          })}

          {recipients.map((rec) => {
            const y = recipientY.get(rec.id) ?? 0;
            const active = isRecipientHighlighted(rec.id);
            const isHovered = activeFocus?.kind === "recipient" && activeFocus.id === rec.id;
            const isUnassigned = rec.id === "unassigned";

            return (
              <g
                key={String(rec.id)}
                transform={`translate(${COL_RIGHT_X}, ${y})`}
                style={{ opacity: active ? 1 : 0.2, transition: "opacity 150ms", cursor: "pointer" }}
                onMouseEnter={() => setHovered({ kind: "recipient", id: rec.id })}
                onMouseLeave={() => setHovered(null)}
                onClick={() => togglePin({ kind: "recipient", id: rec.id })}
              >
                <rect
                  width={COL_RIGHT_W}
                  height={NODE_H}
                  rx={2}
                  fill={isUnassigned ? "#FAFAFA" : isHovered ? "#F8F8F9" : "#FFFFFF"}
                  stroke={isHovered ? "#09090B" : "#D4D4D8"}
                  strokeWidth={isHovered ? 1.5 : 1}
                  strokeDasharray={isUnassigned ? "4 3" : undefined}
                />
                <text
                  x={14}
                  y={27}
                  className={`text-[13px] font-semibold ${isUnassigned ? "fill-[#71717A]" : "fill-[#09090B]"}`}
                >
                  {truncate(rec.name, 22)}
                </text>
                <text x={14} y={47} className="fill-[#71717A] text-[10px] font-mono">
                  {isUnassigned
                    ? rec.claimantCount === 1
                      ? t("graph.unassignedCountOne", { count: rec.claimantCount })
                      : t("graph.unassignedCountMany", { count: rec.claimantCount })
                    : t("graph.recipientCounts", { nom: rec.nominationCount, claim: rec.claimantCount })}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}
