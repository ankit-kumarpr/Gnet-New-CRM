import { useEffect, useMemo, useState } from "react";
import { CheckCircle2, Circle, Plus, RefreshCw, Send, Split, Trash2 } from "lucide-react";
import toast from "react-hot-toast";
import { Button } from "../../components/ui/Button";
import { Input } from "../../components/ui/Input";
import api from "../../services/api";
import { useAuth } from "../../context/AuthContext";
import { cn } from "../../utils/cn";

const selectClass =
  "h-10 w-full rounded-[6px] border border-[#E5EAF1] bg-white px-3 py-2 text-sm focus:border-[#3569A8] focus:outline-none focus:ring-2 focus:ring-[#3569A8]/20";

const todayInput = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

const statusClass = (status) => {
  if (status === "DONE") return "bg-[#16A36A]/12 text-[#16A36A]";
  if (status === "PARTIAL") return "bg-amber-100 text-amber-900";
  if (status === "HOLD") return "bg-orange-100 text-orange-800";
  return "bg-slate-100 text-slate-700";
};

const statusLabel = (status) => {
  if (status === "DONE") return "Complete";
  if (status === "PARTIAL") return "Partial";
  if (status === "HOLD") return "Hold";
  return "Pending";
};

const optionKey = (row) => row._id || `${row.projectId}:${row.serviceId}`;

export function DailyTasks() {
  const { user } = useAuth();
  const [date, setDate] = useState(todayInput());
  const [projects, setProjects] = useState([]);
  const [workBlocks, setWorkBlocks] = useState([]);
  const [tasks, setTasks] = useState([]);
  const [counts, setCounts] = useState({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({ option: "", title: "", work: "" });

  const daySubmitted = tasks.length > 0 && tasks.every((task) => task.submitted);

  const loadOptions = async () => {
    try {
      const res = await api.get("/admin/daily-tasks/options");
      setProjects(res.data.data?.projects || []);
    } catch (error) {
      toast.error(error.response?.data?.message || "Could not load assigned projects");
    }
  };

  const loadWorkItems = async () => {
    try {
      const res = await api.get("/admin/projects/my-work-items");
      setWorkBlocks(res.data.data || []);
    } catch {
      setWorkBlocks([]);
    }
  };

  const loadTasks = async () => {
    try {
      setLoading(true);
      const res = await api.get("/admin/daily-tasks/list", {
        params: { date, assignee: user?._id, limit: 100 },
      });
      setTasks(res.data.data || []);
      setCounts(res.data.counts || {});
    } catch (error) {
      toast.error(error.response?.data?.message || "Could not load todos");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadOptions();
    loadWorkItems();
  }, []);

  useEffect(() => {
    if (user?._id) loadTasks();
  }, [date, user?._id]);

  const setWorkItemStatus = async (block, item, status) => {
    try {
      setSaving(true);
      await api.patch(`/admin/projects/${block.projectId}/work-items`, {
        service: block.serviceId,
        key: item.key,
        status,
      });
      toast.success(status === "DONE" ? "Work item marked done" : "Marked pending");
      await loadWorkItems();
    } catch (error) {
      toast.error(error.response?.data?.message || "Could not update work item");
    } finally {
      setSaving(false);
    }
  };

  const selectedOption = useMemo(
    () => projects.find((row) => optionKey(row) === form.option) || null,
    [projects, form.option],
  );

  const grouped = useMemo(() => {
    const map = new Map();
    for (const task of tasks) {
      const clientKey = String(task.client?._id || task.client || "none");
      const clientName = task.client?.name || task.clientName || "No client";
      if (!map.has(clientKey)) map.set(clientKey, { clientId: clientKey === "none" ? "" : clientKey, clientName, items: [] });
      map.get(clientKey).items.push(task);
    }
    return [...map.values()];
  }, [tasks]);

  const addTodo = async (event) => {
    event.preventDefault();
    if (daySubmitted) return toast.error("Day already submitted");
    if (!selectedOption?.projectId || !selectedOption?.serviceId) {
      return toast.error("Select your assigned project service");
    }
    if (!form.title.trim()) return toast.error("Enter what you will do");
    try {
      setSaving(true);
      await api.post("/admin/daily-tasks/create", {
        date,
        project: selectedOption.projectId,
        service: selectedOption.serviceId,
        title: form.title.trim(),
        work: form.work.trim() || form.title.trim(),
        assignee: user._id,
        status: "PENDING",
      });
      toast.success("Todo added");
      setForm((current) => ({ ...current, title: "", work: "" }));
      await loadTasks();
    } catch (error) {
      toast.error(error.response?.data?.message || "Could not add todo");
    } finally {
      setSaving(false);
    }
  };

  const markFullyComplete = async (task) => {
    if (daySubmitted) return toast.error("Day already submitted");
    const note = window.prompt("Optional note — what was completed fully?", task.workDone || task.work || task.title || "");
    if (note === null) return;
    try {
      setSaving(true);
      await api.patch(`/admin/daily-tasks/${task._id}/status`, {
        status: "DONE",
        workDone: String(note).trim() || task.work || task.title,
        pendingWork: "",
      });
      toast.success("Marked fully complete");
      await loadTasks();
    } catch (error) {
      toast.error(error.response?.data?.message || "Could not update status");
    } finally {
      setSaving(false);
    }
  };

  const markPartial = async (task) => {
    if (daySubmitted) return toast.error("Day already submitted");
    const doneNote = window.prompt("What did you complete (partial)?", task.workDone || "");
    if (doneNote === null) return;
    if (!String(doneNote).trim()) return toast.error("Write what was completed");
    const pendingNote = window.prompt("What is still pending?", task.pendingWork || "");
    if (pendingNote === null) return;
    if (!String(pendingNote).trim()) return toast.error("Write what is still pending");
    try {
      setSaving(true);
      await api.patch(`/admin/daily-tasks/${task._id}/status`, {
        status: "PARTIAL",
        workDone: String(doneNote).trim(),
        pendingWork: String(pendingNote).trim(),
      });
      toast.success("Marked partially complete");
      await loadTasks();
    } catch (error) {
      toast.error(error.response?.data?.message || "Could not update status");
    } finally {
      setSaving(false);
    }
  };

  const markPending = async (task) => {
    if (daySubmitted) return toast.error("Day already submitted");
    try {
      setSaving(true);
      await api.patch(`/admin/daily-tasks/${task._id}/status`, {
        status: "PENDING",
        workDone: "",
        pendingWork: "",
      });
      toast.success("Marked pending");
      await loadTasks();
    } catch (error) {
      toast.error(error.response?.data?.message || "Could not update status");
    } finally {
      setSaving(false);
    }
  };

  const submitDay = async () => {
    if (!tasks.length) return toast.error("Add todos first");
    if (daySubmitted) return toast.error("Already submitted");
    if (!window.confirm("Final submit this day's todos? After submit you cannot edit them.")) return;
    try {
      setSaving(true);
      await api.post("/admin/daily-tasks/submit-day", { date });
      toast.success("Day submitted");
      await loadTasks();
    } catch (error) {
      toast.error(error.response?.data?.message || "Could not submit day");
    } finally {
      setSaving(false);
    }
  };

  const removeTodo = async (task) => {
    if (daySubmitted) return toast.error("Day already submitted");
    if (!window.confirm("Delete this todo?")) return;
    try {
      setSaving(true);
      await api.delete(`/admin/daily-tasks/${task._id}`);
      toast.success("Deleted");
      await loadTasks();
    } catch (error) {
      toast.error(error.response?.data?.message || "Could not delete");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#26364A]">My daily todos</h1>
          <p className="mt-1 text-sm text-[#718096]">
            Past dates bhi select karke submit kar sakte ho. Galati se submit ho jaye to admin/RM reverse kar sakte hain.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => { loadTasks(); loadWorkItems(); }}
            disabled={loading || saving}
          >
            <RefreshCw className={cn("mr-2 h-4 w-4", loading && "animate-spin")} />
            Refresh
          </Button>
          <Button type="button" onClick={submitDay} disabled={saving || !tasks.length || daySubmitted}>
            <Send className="mr-2 h-4 w-4" />
            {daySubmitted ? "Submitted" : "Final submit"}
          </Button>
        </div>
      </div>

      {workBlocks.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-sm font-semibold text-[#26364A]">Assigned project work</h2>
          {workBlocks.map((block) => (
            <div key={`${block.projectId}:${block.serviceId}`} className="rounded-[10px] border border-[#E5EAF1] bg-white p-4 shadow-sm">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-sm font-semibold text-[#26364A]">
                    {[block.clientName, block.projectName, block.serviceName].filter(Boolean).join(" · ")}
                  </p>
                  <p className="text-xs text-[#718096]">
                    {block.progress?.done || 0}/{block.progress?.total || 0} done · {block.progress?.percent || 0}%
                  </p>
                </div>
              </div>
              <ul className="space-y-2">
                {(block.items || []).map((item) => (
                  <li key={item.key} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-slate-100 bg-slate-50/80 px-3 py-2">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-800">
                        {item.label}
                        {item.weight > 0 ? <span className="ml-1 text-xs text-slate-500">({item.weight}%)</span> : null}
                      </p>
                      <p className={cn("text-[11px] font-semibold", item.status === "DONE" ? "text-[#16A36A]" : "text-slate-500")}>
                        {item.status === "DONE" ? "Done" : "Pending"}
                      </p>
                    </div>
                    <div className="flex gap-2">
                      <Button type="button" size="sm" variant={item.status === "DONE" ? "default" : "outline"} disabled={saving} onClick={() => setWorkItemStatus(block, item, "DONE")}>
                        <CheckCircle2 className="mr-1.5 h-3.5 w-3.5" />
                        Done
                      </Button>
                      <Button type="button" size="sm" variant={item.status === "PENDING" ? "secondary" : "outline"} disabled={saving} onClick={() => setWorkItemStatus(block, item, "PENDING")}>
                        <Circle className="mr-1.5 h-3.5 w-3.5" />
                        Pending
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </section>
      )}

      <div className="flex flex-wrap items-end gap-3 rounded-[10px] border border-[#E5EAF1] bg-white p-4 shadow-sm">
        <div>
          <label className="mb-1 block text-xs font-medium text-[#718096]">Date (past dates + submit OK)</label>
          <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="w-44" />
        </div>
        <div className="flex flex-wrap gap-2 text-xs">
          <span className="rounded-[6px] bg-slate-100 px-2.5 py-1 font-medium text-slate-700">All {counts.ALL || tasks.length || 0}</span>
          <span className="rounded-[6px] bg-slate-100 px-2.5 py-1 font-medium text-slate-700">Pending {counts.PENDING || 0}</span>
          <span className="rounded-[6px] bg-amber-100 px-2.5 py-1 font-medium text-amber-900">Partial {counts.PARTIAL || 0}</span>
          <span className="rounded-[6px] bg-[#16A36A]/12 px-2.5 py-1 font-medium text-[#16A36A]">Done {counts.DONE || 0}</span>
          {daySubmitted ? (
            <span className="rounded-[6px] bg-[#3569A8]/12 px-2.5 py-1 font-medium text-[#3569A8]">Submitted</span>
          ) : null}
        </div>
      </div>

      <form onSubmit={addTodo} className="grid gap-3 rounded-[10px] border border-[#E5EAF1] bg-white p-4 shadow-sm sm:grid-cols-2 lg:grid-cols-4">
        <div className="lg:col-span-1">
          <label className="mb-1 block text-xs font-medium text-[#718096]">Assigned project · service *</label>
          <select
            className={selectClass}
            value={form.option}
            onChange={(e) => setForm((current) => ({ ...current, option: e.target.value }))}
            disabled={saving || daySubmitted}
          >
            <option value="">Select project service</option>
            {projects.map((project) => (
              <option key={optionKey(project)} value={optionKey(project)}>
                {[project.clientName, project.name, project.serviceName].filter(Boolean).join(" · ")}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-[#718096]">Todo *</label>
          <Input
            placeholder="e.g. 3 reels for Instagram"
            value={form.title}
            onChange={(e) => setForm((current) => ({ ...current, title: e.target.value }))}
            disabled={saving || daySubmitted}
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-[#718096]">Detail (optional)</label>
          <Input
            placeholder="More detail…"
            value={form.work}
            onChange={(e) => setForm((current) => ({ ...current, work: e.target.value }))}
            disabled={saving || daySubmitted}
          />
        </div>
        <div className="flex items-end">
          <Button type="submit" className="w-full" disabled={saving || !projects.length || daySubmitted}>
            <Plus className="mr-2 h-4 w-4" />
            Add todo
          </Button>
        </div>
      </form>

      {loading ? (
        <p className="rounded-[10px] border border-[#E5EAF1] bg-white p-6 text-sm text-[#718096]">Loading todos...</p>
      ) : grouped.length === 0 ? (
        <p className="rounded-[10px] border border-[#E5EAF1] bg-white p-6 text-sm text-[#718096]">
          No todos for this date. Pick an assigned project service and add what you will do today.
        </p>
      ) : (
        <div className="space-y-4">
          {grouped.map((group) => (
            <section key={group.clientId || group.clientName} className="overflow-hidden rounded-[10px] border border-[#E5EAF1] bg-white shadow-sm">
              <div className="border-b border-[#E5EAF1] bg-[#F7F9FC] px-4 py-3">
                <h2 className="text-sm font-semibold text-[#26364A]">{group.clientName}</h2>
                <p className="text-xs text-[#718096]">{group.items.length} todo(s)</p>
              </div>
              <ul className="divide-y divide-[#E5EAF1]">
                {group.items.map((task) => (
                  <li key={task._id} className="flex flex-wrap items-start justify-between gap-3 px-4 py-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm font-medium text-[#26364A]">{task.title}</p>
                        <span className={cn("rounded-[6px] px-2 py-0.5 text-[11px] font-semibold", statusClass(task.status))}>
                          {statusLabel(task.status)}
                        </span>
                      </div>
                      <p className="mt-0.5 text-xs text-[#718096]">
                        {task.project?.name || task.projectName || "Project"}
                        {task.serviceName || task.service?.name ? ` · ${task.serviceName || task.service?.name}` : ""}
                      </p>
                      {task.workDone ? <p className="mt-1 text-xs text-[#16A36A]">Done: {task.workDone}</p> : null}
                      {task.pendingWork ? <p className="mt-0.5 text-xs text-amber-800">Pending: {task.pendingWork}</p> : null}
                    </div>
                    {!daySubmitted && (
                      <div className="flex flex-wrap items-center gap-2">
                        <Button type="button" size="sm" variant={task.status === "DONE" ? "default" : "outline"} disabled={saving} onClick={() => markFullyComplete(task)}>
                          <CheckCircle2 className="mr-1.5 h-3.5 w-3.5" />
                          Fully
                        </Button>
                        <Button type="button" size="sm" variant={task.status === "PARTIAL" ? "secondary" : "outline"} disabled={saving} onClick={() => markPartial(task)}>
                          <Split className="mr-1.5 h-3.5 w-3.5" />
                          Partial
                        </Button>
                        <Button type="button" size="sm" variant={task.status === "PENDING" ? "secondary" : "outline"} disabled={saving} onClick={() => markPending(task)}>
                          <Circle className="mr-1.5 h-3.5 w-3.5" />
                          Pending
                        </Button>
                        <Button type="button" size="icon" variant="ghost" disabled={saving} onClick={() => removeTodo(task)} title="Delete">
                          <Trash2 className="h-4 w-4 text-[#DC5454]" />
                        </Button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
