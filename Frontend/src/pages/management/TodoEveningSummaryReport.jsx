import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { RefreshCw, Undo2 } from "lucide-react";
import toast from "react-hot-toast";
import { Button } from "../../components/ui/Button";
import { Input } from "../../components/ui/Input";
import api from "../../services/api";
import { useAuth } from "../../context/AuthContext";
import { cn } from "../../utils/cn";
import { formatDate } from "./projectOptions";
import { selectClass, todayInput, useCanSeeEveningSummary } from "./todoReportShared";

export function TodoEveningSummaryReport() {
  const { hasPermission, user } = useAuth();
  const canSeeAll = useCanSeeEveningSummary(user, hasPermission);
  const canReverse =
    String(user?.userType || "").toUpperCase() === "ADMIN"
    || hasPermission("MANAGE_DAILY_TASKS")
    || hasPermission("EDIT_DAILY_TASKS");
  const [params, setParams] = useSearchParams();

  const [date, setDate] = useState(params.get("date") || todayInput());
  const [assignee, setAssignee] = useState(params.get("assignee") || "");
  const [project, setProject] = useState(params.get("project") || "");
  const [employees, setEmployees] = useState([]);
  const [projects, setProjects] = useState([]);
  const [payload, setPayload] = useState(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!canSeeAll) return;
    let cancelled = false;
    Promise.all([
      api.get("/admin/daily-tasks/options"),
      api.get("/admin/projects/list", { params: { limit: 500 } }),
    ])
      .then(([optionsRes, projectsRes]) => {
        if (cancelled) return;
        setEmployees(optionsRes.data.data?.employees || []);
        setProjects(projectsRes.data.data || []);
      })
      .catch(() => {
        if (!cancelled) toast.error("Could not load filters");
      });
    return () => { cancelled = true; };
  }, [canSeeAll]);

  const load = async () => {
    if (!canSeeAll) return;
    if (!date || !assignee) {
      setPayload(null);
      return;
    }
    try {
      setLoading(true);
      const query = { date, assignee };
      if (project) query.project = project;
      const res = await api.get("/admin/daily-tasks/day-summary", { params: query });
      setPayload(res.data.data);
      setParams({ date, assignee, ...(project ? { project } : {}) }, { replace: true });
    } catch (error) {
      toast.error(error.response?.data?.message || "Could not load summary");
      setPayload(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (date && assignee) load();
  }, [date, assignee, project, canSeeAll]);

  const reverseSubmit = async () => {
    if (!date || !assignee) return;
    if (!window.confirm("Reverse submit? Employee will be able to edit and submit again for this date.")) return;
    try {
      setSaving(true);
      await api.post("/admin/daily-tasks/unsubmit-day", { date, assignee });
      toast.success("Submit reversed — employee can update again");
      await load();
    } catch (error) {
      toast.error(error.response?.data?.message || "Could not reverse submit");
    } finally {
      setSaving(false);
    }
  };

  if (!canSeeAll) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-slate-500">
        You do not have access to evening summary.
      </div>
    );
  }

  const summary = payload?.summary;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#26364A]">Evening todo summary</h1>
          <p className="mt-1 text-sm text-[#718096]">
            One employee + one date: complete / partial / pending summary (project filter optional).
          </p>
        </div>
        <Button type="button" variant="outline" onClick={load} disabled={loading || !assignee}>
          <RefreshCw className={cn("mr-2 h-4 w-4", loading && "animate-spin")} />
          Refresh
        </Button>
      </div>

      <div className="grid gap-3 rounded-[10px] border border-[#E5EAF1] bg-white p-4 shadow-sm sm:grid-cols-2 lg:grid-cols-3">
        <div>
          <label className="mb-1 block text-xs font-medium text-[#718096]">Date *</label>
          <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-[#718096]">Employee *</label>
          <select className={selectClass} value={assignee} onChange={(e) => setAssignee(e.target.value)}>
            <option value="">Select employee</option>
            {employees.map((person) => (
              <option key={person._id} value={person._id}>{person.name}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-[#718096]">Project</label>
          <select className={selectClass} value={project} onChange={(e) => setProject(e.target.value)}>
            <option value="">All projects</option>
            {projects.map((row) => (
              <option key={row._id} value={row._id}>
                {row.client?.name ? `${row.client.name} · ` : ""}{row.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {!assignee ? (
        <p className="rounded-[10px] border border-[#E5EAF1] bg-white p-6 text-sm text-[#718096]">
          Select employee and date to view their evening summary.
        </p>
      ) : loading ? (
        <p className="rounded-[10px] border border-[#E5EAF1] bg-white p-6 text-sm text-[#718096]">Loading summary...</p>
      ) : !payload ? (
        <p className="rounded-[10px] border border-[#E5EAF1] bg-white p-6 text-sm text-[#718096]">No data.</p>
      ) : (
        <div className="space-y-4">
          <div className="rounded-[10px] border border-[#E5EAF1] bg-white p-4 shadow-sm">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold text-[#26364A]">{payload.employee?.name || "Employee"}</h2>
                <p className="text-sm text-[#718096]">
                  {formatDate(payload.date)}
                  {payload.employee?.department ? ` · ${payload.employee.department}` : ""}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex flex-wrap gap-2 text-xs">
                  <span className="rounded-[6px] bg-slate-100 px-2.5 py-1 font-medium text-slate-700">Total {summary?.total || 0}</span>
                  <span className="rounded-[6px] bg-[#16A36A]/12 px-2.5 py-1 font-medium text-[#16A36A]">Done {summary?.done || 0}</span>
                  <span className="rounded-[6px] bg-amber-100 px-2.5 py-1 font-medium text-amber-900">Partial {summary?.partial || 0}</span>
                  <span className="rounded-[6px] bg-slate-100 px-2.5 py-1 font-medium text-slate-700">Pending {summary?.pending || 0}</span>
                  {summary?.submitted ? (
                    <span className="rounded-[6px] bg-[#3569A8]/12 px-2.5 py-1 font-medium text-[#3569A8]">Submitted</span>
                  ) : (
                    <span className="rounded-[6px] bg-orange-100 px-2.5 py-1 font-medium text-orange-800">Not submitted</span>
                  )}
                </div>
                {canReverse && summary?.submitted ? (
                  <Button type="button" size="sm" variant="outline" disabled={saving || loading} onClick={reverseSubmit}>
                    <Undo2 className="mr-1.5 h-3.5 w-3.5" />
                    Reverse submit
                  </Button>
                ) : null}
              </div>
            </div>
          </div>

          {(payload.projects || []).length === 0 ? (
            <p className="rounded-[10px] border border-[#E5EAF1] bg-white p-6 text-sm text-[#718096]">No todos for this employee on this date.</p>
          ) : (
            payload.projects.map((block) => (
              <section key={block.projectId || block.projectName} className="overflow-hidden rounded-[10px] border border-[#E5EAF1] bg-white shadow-sm">
                <div className="border-b border-[#E5EAF1] bg-[#F7F9FC] px-4 py-3">
                  <h3 className="text-sm font-semibold text-[#26364A]">
                    {[block.clientName, block.projectName].filter(Boolean).join(" · ")}
                  </h3>
                </div>
                <div className="grid gap-4 p-4 lg:grid-cols-3">
                  <SummaryColumn title="Complete" tone="done" items={block.done} empty="None complete" />
                  <SummaryColumn title="Partially pending" tone="partial" items={block.partial} empty="None partial" showPartial />
                  <SummaryColumn title="Pending" tone="pending" items={block.pending} empty="None pending" />
                </div>
              </section>
            ))
          )}
        </div>
      )}
    </div>
  );
}

function SummaryColumn({ title, tone, items, empty, showPartial = false }) {
  const toneClass =
    tone === "done"
      ? "border-[#16A36A]/25 bg-[#16A36A]/5"
      : tone === "partial"
        ? "border-amber-200 bg-amber-50/60"
        : "border-slate-200 bg-slate-50/80";

  return (
    <div className={cn("rounded-lg border p-3", toneClass)}>
      <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-600">
        {title} ({items?.length || 0})
      </h4>
      {!items?.length ? (
        <p className="text-xs text-slate-500">{empty}</p>
      ) : (
        <ul className="space-y-2">
          {items.map((item) => (
            <li key={item._id} className="rounded-md bg-white/80 px-2.5 py-2 text-sm shadow-sm">
              <p className="font-medium text-slate-900">{item.title}</p>
              {item.serviceName ? <p className="text-[11px] text-slate-500">{item.serviceName}</p> : null}
              {item.workDone ? <p className="mt-1 text-xs text-[#16A36A]">Done: {item.workDone}</p> : null}
              {showPartial && item.pendingWork ? (
                <p className="mt-0.5 text-xs text-amber-800">Pending: {item.pendingWork}</p>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
