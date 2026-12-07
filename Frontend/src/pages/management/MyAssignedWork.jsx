import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import toast from "react-hot-toast";
import { Button } from "../../components/ui/Button";
import { Input } from "../../components/ui/Input";
import api from "../../services/api";
import { cn } from "../../utils/cn";

const selectClass =
  "h-10 w-full rounded-[6px] border border-[#E5EAF1] bg-white px-3 py-2 text-sm focus:border-[#3569A8] focus:outline-none focus:ring-2 focus:ring-[#3569A8]/20";

const todayInput = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

const emptyForm = () => ({
  workDate: todayInput(),
  completedToday: "",
  workDescription: "",
  remainingWork: "",
  blocker: "",
});

const canChangeReport = (row) => row?.status === "SUBMITTED" || row?.status === "REJECTED";

export function MyAssignedWork() {
  const [data, setData] = useState({ projects: [], services: [], tasks: [], reports: [] });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [selectedTask, setSelectedTask] = useState("");
  const [editingId, setEditingId] = useState("");
  const [form, setForm] = useState(emptyForm());

  const load = async () => {
    try {
      setLoading(true);
      const res = await api.get("/admin/project-delivery/my-work");
      setData(res.data.data || { projects: [], services: [], tasks: [], reports: [] });
    } catch (error) {
      toast.error(error.response?.data?.message || "Could not load assigned work");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  const resetForm = () => {
    setEditingId("");
    setSelectedTask("");
    setForm(emptyForm());
  };

  const startEdit = (row) => {
    if (!canChangeReport(row)) {
      toast.error("Approved reports cannot be edited");
      return;
    }
    setEditingId(row._id);
    setSelectedTask(row.task?._id || row.task || "");
    setForm({
      workDate: row.workDate ? new Date(row.workDate).toISOString().slice(0, 10) : todayInput(),
      completedToday: String(row.submittedCompleted ?? row.completedToday ?? ""),
      workDescription: row.workDescription || "",
      remainingWork: row.remainingWork || "",
      blocker: row.blocker || "",
    });
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const submitReport = async (event) => {
    event.preventDefault();
    if (!selectedTask && !editingId) return toast.error("Select a task");
    try {
      setSaving(true);
      const payload = {
        workDate: form.workDate,
        completedToday: Number(form.completedToday) || 0,
        workDescription: form.workDescription,
        remainingWork: form.remainingWork,
        blocker: form.blocker,
      };
      if (editingId) {
        await api.patch(`/admin/project-delivery/reports/${editingId}`, payload);
        toast.success("Report updated");
      } else {
        await api.post(`/admin/project-delivery/tasks/${selectedTask}/reports`, payload);
        toast.success("Report submitted for RM approval");
      }
      resetForm();
      await load();
    } catch (error) {
      toast.error(error.response?.data?.message || (editingId ? "Update failed" : "Submit failed"));
    } finally {
      setSaving(false);
    }
  };

  const deleteReport = async (row) => {
    if (!canChangeReport(row)) {
      toast.error("Approved reports cannot be deleted");
      return;
    }
    if (!window.confirm("Delete this report before approval?")) return;
    try {
      setSaving(true);
      await api.delete(`/admin/project-delivery/reports/${row._id}`);
      toast.success("Report deleted");
      if (editingId === row._id) resetForm();
      await load();
    } catch (error) {
      toast.error(error.response?.data?.message || "Delete failed");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-[#26364A]">My assigned work</h1>
        <p className="mt-1 text-sm text-[#718096]">
          Only your assigned projects, services and tasks. Submit one daily report per task — RM approval updates progress.
          Pending reports can be edited or deleted before approval.
        </p>
      </div>

      {loading ? (
        <p className="rounded-[10px] border border-[#E5EAF1] bg-white p-6 text-sm text-[#718096]">Loading...</p>
      ) : (
        <>
          <div className="grid gap-4 lg:grid-cols-3">
            <section className="rounded-[10px] border border-[#E5EAF1] bg-white p-4 shadow-sm lg:col-span-1">
              <h2 className="text-sm font-semibold text-[#26364A]">Projects ({data.projects.length})</h2>
              <ul className="mt-3 space-y-2">
                {data.projects.length === 0 && <li className="text-sm text-slate-500">No assigned projects.</li>}
                {data.projects.map((project) => (
                  <li key={project._id} className="rounded-lg border border-slate-100 px-3 py-2">
                    <Link to={`/dashboard/projects/${project._id}`} className="text-sm font-medium text-[#3569A8] hover:underline">
                      {project.name}
                    </Link>
                    <p className="text-xs text-slate-500">
                      {project.client?.name || "Client"} · {Math.round(project.approvedProgress || 0)}% approved
                    </p>
                  </li>
                ))}
              </ul>
            </section>

            <section className="rounded-[10px] border border-[#E5EAF1] bg-white p-4 shadow-sm lg:col-span-2">
              <h2 className="text-sm font-semibold text-[#26364A]">My tasks ({data.tasks.length})</h2>
              <ul className="mt-3 divide-y divide-slate-100">
                {data.tasks.length === 0 && <li className="py-4 text-sm text-slate-500">No tasks assigned.</li>}
                {data.tasks.map((task) => (
                  <li key={task._id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                    <div>
                      <p className="text-sm font-medium text-[#26364A]">{task.title}</p>
                      <p className="text-xs text-slate-500">
                        {task.project?.name || "Project"} · {task.workType} target {task.target} · approved {task.approvedDone}/{task.target} ({Math.round(task.approvedProgress || 0)}%)
                      </p>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant={selectedTask === task._id && !editingId ? "default" : "outline"}
                      onClick={() => {
                        setEditingId("");
                        setSelectedTask(task._id);
                        setForm((current) => ({ ...emptyForm(), workDate: current.workDate || todayInput() }));
                      }}
                    >
                      Report
                    </Button>
                  </li>
                ))}
              </ul>
            </section>
          </div>

          <form onSubmit={submitReport} className="grid gap-3 rounded-[10px] border border-[#E5EAF1] bg-white p-4 shadow-sm sm:grid-cols-2 lg:grid-cols-3">
            <div className="sm:col-span-2 lg:col-span-3 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-[#26364A]">
                {editingId ? "Edit pending report" : "Submit daily work report"}
              </h2>
              {editingId && (
                <Button type="button" size="sm" variant="outline" onClick={resetForm} disabled={saving}>
                  Cancel edit
                </Button>
              )}
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">Task *</label>
              <select
                className={selectClass}
                value={selectedTask}
                onChange={(e) => setSelectedTask(e.target.value)}
                disabled={saving || !!editingId}
              >
                <option value="">Select assigned task</option>
                {data.tasks.map((task) => (
                  <option key={task._id} value={task._id}>{task.title}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">Work date *</label>
              <Input type="date" value={form.workDate} onChange={(e) => setForm((c) => ({ ...c, workDate: e.target.value }))} disabled={saving || !!editingId} />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">Completed today (qty / %)</label>
              <Input type="number" min="0" step="0.01" value={form.completedToday} onChange={(e) => setForm((c) => ({ ...c, completedToday: e.target.value }))} disabled={saving} />
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-medium text-slate-600">Work description</label>
              <Input value={form.workDescription} onChange={(e) => setForm((c) => ({ ...c, workDescription: e.target.value }))} disabled={saving} placeholder="What did you finish?" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">Remaining work</label>
              <Input value={form.remainingWork} onChange={(e) => setForm((c) => ({ ...c, remainingWork: e.target.value }))} disabled={saving} />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">Blocker</label>
              <Input value={form.blocker} onChange={(e) => setForm((c) => ({ ...c, blocker: e.target.value }))} disabled={saving} />
            </div>
            <div className="flex items-end">
              <Button type="submit" className="w-full" disabled={saving || (!selectedTask && !editingId)}>
                {saving ? "Saving..." : editingId ? "Update report" : "Submit for approval"}
              </Button>
            </div>
          </form>

          <section className="rounded-[10px] border border-[#E5EAF1] bg-white p-4 shadow-sm">
            <h2 className="text-sm font-semibold text-[#26364A]">Recent reports</h2>
            <ul className="mt-3 divide-y divide-slate-100">
              {(data.reports || []).length === 0 && <li className="py-3 text-sm text-slate-500">No reports yet.</li>}
              {(data.reports || []).map((row) => (
                <li key={row._id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                  <span>{row.task?.title || "Task"} · {row.workDate ? new Date(row.workDate).toLocaleDateString("en-IN") : "—"}</span>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={cn(
                      "rounded-full px-2 py-0.5 text-xs font-semibold",
                      row.status === "APPROVED" ? "bg-emerald-50 text-emerald-800" : row.status === "REJECTED" ? "bg-red-50 text-red-700" : "bg-amber-50 text-amber-800"
                    )}>{row.status}</span>
                    {canChangeReport(row) && (
                      <>
                        <Button type="button" size="sm" variant="outline" onClick={() => startEdit(row)} disabled={saving}>
                          Edit
                        </Button>
                        <Button type="button" size="sm" variant="outline" onClick={() => deleteReport(row)} disabled={saving}>
                          Delete
                        </Button>
                      </>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        </>
      )}
    </div>
  );
}
