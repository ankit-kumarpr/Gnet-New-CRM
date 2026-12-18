import { Plus, Trash2 } from "lucide-react";
import { Button } from "../../components/ui/Button";
import { Input } from "../../components/ui/Input";
import { cn } from "../../utils/cn";

/** Optional work lines with % — no quantity mode. */
export const defaultSimplePlan = () => ({
  mode: "SIMPLE",
  lines: [],
});

export const suggestPlanForService = () => defaultSimplePlan();

const clampPercent = (value) => {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.min(100, Math.round(n));
};

/** Normalize any legacy QUANTITY/PERCENT plan (or free text) into simple % lines. */
export const toSimplePlan = (value, workText = "") => {
  if (value?.mode === "SIMPLE" && Array.isArray(value.lines)) {
    return {
      mode: "SIMPLE",
      lines: value.lines.map((row) => ({
        label: String(row?.label || ""),
        percent: clampPercent(row?.percent ?? 0),
      })),
    };
  }
  if (value?.mode === "PERCENT" && Array.isArray(value.phases) && value.phases.length) {
    return {
      mode: "SIMPLE",
      lines: value.phases.map((row) => ({
        label: String(row?.label || "").trim(),
        percent: clampPercent(row?.percent ?? 0),
      })),
    };
  }
  if (value?.mode === "QUANTITY" && Array.isArray(value.deliverables) && value.deliverables.length) {
    return {
      mode: "SIMPLE",
      lines: value.deliverables.map((row) => ({
        label: String(row?.label || "").trim(),
        percent: clampPercent(row?.percent ?? row?.quantity ?? 0),
      })),
    };
  }
  const fromWork = String(workText || "")
    .split(/\n|·|;/)
    .map((part) => part.trim())
    .filter(Boolean);
  if (fromWork.length) {
    return {
      mode: "SIMPLE",
      lines: fromWork.map((part) => {
        const match = part.match(/^(.*?)(?:\s+(\d+)\s*%?)?$/);
        return {
          label: String(match?.[1] || part).trim(),
          percent: clampPercent(match?.[2] || 0),
        };
      }),
    };
  }
  return defaultSimplePlan();
};

export const filledLines = (plan) => (
  (plan?.lines || []).filter((row) => String(row?.label || "").trim())
);

export const linesToWorkText = (plan) => (
  filledLines(plan)
    .map((row) => {
      const label = String(row.label || "").trim();
      const percent = clampPercent(row.percent);
      return percent > 0 ? `${label} ${percent}%` : label;
    })
    .join(" · ")
);

/** Payload shape backend understands — always % phases. */
export const toBackendWorkPlan = (plan) => {
  const lines = filledLines(plan);
  if (!lines.length) return null;
  return {
    mode: "PERCENT",
    deliverables: [],
    phases: lines.map((row, index) => ({
      key: `LINE_${index + 1}`,
      label: String(row.label || "").trim(),
      percent: clampPercent(row.percent),
    })),
  };
};

export function ServiceWorkPlanEditor({ value, onChange, disabled, compact = false }) {
  // Default = no rows. User creates lines only via +.
  const plan = value?.mode === "SIMPLE"
    ? { mode: "SIMPLE", lines: Array.isArray(value.lines) ? value.lines : [] }
    : toSimplePlan(value);

  const updateLine = (index, patch) => {
    onChange({
      mode: "SIMPLE",
      lines: (plan.lines || []).map((row, i) => (i === index ? { ...row, ...patch } : row)),
    });
  };

  const addLine = () => {
    onChange({
      mode: "SIMPLE",
      lines: [...(plan.lines || []), { label: "", percent: 0 }],
    });
  };

  const removeLine = (index) => {
    onChange({
      mode: "SIMPLE",
      lines: (plan.lines || []).filter((_, i) => i !== index),
    });
  };

  const inputClass = cn("h-8 px-2 py-0.5 text-sm", compact && "text-xs");
  const lines = plan.lines || [];

  return (
    <div className={cn("space-y-2", compact && "space-y-1.5")}>
      <div className="mb-1 flex items-center justify-between gap-2">
        <p className="text-xs font-medium text-slate-700">Work <span className="font-normal text-slate-500">(optional, %)</span></p>
        <Button type="button" variant="outline" size="sm" className="h-7 px-2 text-xs" onClick={addLine} disabled={disabled}>
          <Plus className="mr-1 h-3 w-3" /> Add
        </Button>
      </div>
      {lines.length === 0 ? (
        <p className="text-[11px] text-slate-500">Optional — click Add to enter work with %.</p>
      ) : (
        <div className="space-y-1.5">
          {lines.map((row, index) => (
            <div key={index} className="grid grid-cols-[1fr_64px_28px] gap-1.5">
              <Input
                className={inputClass}
                placeholder="e.g. Design / SEO…"
                value={row.label}
                onChange={(e) => updateLine(index, { label: e.target.value })}
                disabled={disabled}
              />
              <Input
                className={inputClass}
                type="number"
                min={0}
                max={100}
                placeholder="%"
                value={row.percent === 0 || row.percent === "" ? "" : row.percent}
                onChange={(e) => updateLine(index, { percent: e.target.value })}
                disabled={disabled}
              />
              <button
                type="button"
                className="text-slate-400 hover:text-rose-600"
                onClick={() => removeLine(index)}
                disabled={disabled}
                title="Remove"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
