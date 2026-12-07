import { useEffect, useState } from "react";
import toast from "react-hot-toast";
import { Button } from "../../components/ui/Button";
import { Input } from "../../components/ui/Input";
import api from "../../services/api";
import { useAuth } from "../../context/AuthContext";
import { cn } from "../../utils/cn";

const selectClass =
  "h-10 w-full rounded-[6px] border border-[#E5EAF1] bg-white px-3 py-2 text-sm focus:border-[#3569A8] focus:outline-none focus:ring-2 focus:ring-[#3569A8]/20";

export function ProjectDeliveryPanel({ projectId }) {
  const { user } = useAuth();
  const [tab, setTab] = useState("overview");
  const [delivery, setDelivery] = useState(null);
  const [reports, setReports] = useState([]);
  const [activity, setActivity] = useState([]);
  const [loading, setLoading] = useState(true);
  const [taskForm, setTaskForm] = useState({ serviceId: "", title: "", target: "", workType: "QUANTITY" });
  const [saving, setSaving] = useState(false);

  const load = async () => {
    try {
      setLoading(true);
      const [delRes, repRes, actRes] = await Promise.all([
        api.get(`/admin/project-delivery/projects/${projectId}`),
        api.get("/admin/project-delivery/reports", { params: { project: projectId, limit: 50 } }),
        api.get(`/admin/project-delivery/projects/${projectId}/activity`),
      ]);
      setDelivery(delRes.data.data);
      setReports(repRes.data.data || []);
      setActivity(actRes.data.data || []);
      const firstService = delRes.data.data?.deliveryServices?.[0]?._id || "";
      setTaskForm((current) => ({ ...current, serviceId: current.serviceId || firstService }));
    } catch (error) {
      toast.error(error.response?.data?.message || "Could not load delivery data");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { if (projectId) load(); }, [projectId]);

  const addTask = async (event) => {
    event.preventDefault();
    if (!taskForm.serviceId || !taskForm.title.trim()) return toast.error("Service and title required");
    try {
      setSaving(true);
      await api.post(`/admin/project-delivery/services/${taskForm.serviceId}/tasks`, {
        title: taskForm.title.trim(),
        target: Number(taskForm.target) || 0,
        workType: taskForm.workType,
      });
      toast.success("Task created");
      setTaskForm((c) => ({ ...c, title: "", target: "" }));
      await load();
    } catch (error) {
      toast.error(error.response?.data?.message || "Could not create task");
    } finally {
      setSaving(false);
    }
  };

  const review = async (reportId, decision) => {
    const remark = window.prompt(decision === "APPROVED" ? "Optional approval remark" : "Rejection remark") || "";
    if (decision === "REJECTED" && !remark.trim()) return toast.error("Remark required to reject");
    try {
      await api.post(`/admin/project-delivery/reports/${reportId}/review`, { decision, remark });
      toast.success(decision === "APPROVED" ? "Approved" : "Rejected");
      await load();
    } catch (error) {
      toast.error(error.response?.data?.message || "Review failed");
    }
  };

  if (loading) return <p className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-500">Loading delivery...</p>;
  if (!delivery) return null;

  const services = delivery.deliveryServices || [];
  const canReview =
    !!delivery.canApprove
    || String(user?.userType || "").toUpperCase() === "ADMIN"
    || (user?.permissions || []).includes("MANAGE_PROJECTS");

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {["overview", "tasks", "reports", "activity"].map((key) => (
          <Button key={key} type="button" size="sm" variant={tab === key ? "default" : "outline"} onClick={() => setTab(key)}>
            {key === "overview" ? "Services & progress" : key === "tasks" ? "Tasks" : key === "reports" ? `Reports (${delivery.pendingReports || 0} pending)` : "Activity"}
          </Button>
        ))}
      </div>

      {tab === "overview" && (
        <div className="grid gap-3 md:grid-cols-2">
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <p className="text-xs text-slate-500">Project approved progress</p>
            <p className="text-2xl font-semibold text-[#26364A]">{Math.round(delivery.approvedProgress || 0)}%</p>
            <p className="text-xs text-slate-500">Submitted {Math.round(delivery.submittedProgress || 0)}%</p>
          </div>
          {services.map((svc) => (
            <div key={svc._id} className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-sm font-semibold text-[#26364A]">{svc.service?.name || "Service"}</p>
              <p className="text-xs text-slate-500">{svc.employee?.name || "—"} · {svc.workType} · target {svc.target}</p>
              <p className="mt-2 text-lg font-semibold">{Math.round(svc.approvedProgress || 0)}% approved</p>
              <p className="text-xs text-slate-500">{(svc.tasks || []).length} task(s) · status {svc.status}</p>
            </div>
          ))}
          {!services.length && (
            <p className="text-sm text-slate-500 md:col-span-2">No delivery services yet. Edit the project assignments or sync services.</p>
          )}
        </div>
      )}

      {tab === "tasks" && (
        <div className="space-y-4">
          {(delivery.canEdit || delivery.isLead) && (
            <form onSubmit={addTask} className="grid gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-4">
              <select className={selectClass} value={taskForm.serviceId} onChange={(e) => setTaskForm((c) => ({ ...c, serviceId: e.target.value }))}>
                <option value="">Service</option>
                {services.map((svc) => (
                  <option key={svc._id} value={svc._id}>{svc.service?.name || "Service"}</option>
                ))}
              </select>
              <Input placeholder="Task title" value={taskForm.title} onChange={(e) => setTaskForm((c) => ({ ...c, title: e.target.value }))} />
              <Input placeholder="Target" type="number" min="0" value={taskForm.target} onChange={(e) => setTaskForm((c) => ({ ...c, target: e.target.value }))} />
              <Button type="submit" disabled={saving}>{saving ? "Saving..." : "Add task"}</Button>
            </form>
          )}
          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
            <table className="min-w-full text-sm">
              <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500">
                <tr>
                  <th className="px-4 py-3">Task</th>
                  <th className="px-4 py-3">Assignee</th>
                  <th className="px-4 py-3">Progress</th>
                  <th className="px-4 py-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {services.flatMap((svc) => (svc.tasks || []).map((task) => (
                  <tr key={task._id}>
                    <td className="px-4 py-3">
                      <p className="font-medium">{task.title}</p>
                      <p className="text-xs text-slate-500">{svc.service?.name}</p>
                    </td>
                    <td className="px-4 py-3">{task.assignee?.name || "—"}</td>
                    <td className="px-4 py-3">{task.approvedDone}/{task.target} ({Math.round(task.approvedProgress || 0)}%)</td>
                    <td className="px-4 py-3">{task.status}</td>
                  </tr>
                )))}
                {!services.some((svc) => (svc.tasks || []).length) && (
                  <tr><td colSpan={4} className="px-4 py-6 text-center text-slate-500">No tasks yet.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === "reports" && (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          <table className="min-w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500">
              <tr>
                <th className="px-4 py-3">Date</th>
                <th className="px-4 py-3">Employee</th>
                <th className="px-4 py-3">Task</th>
                <th className="px-4 py-3">Done</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {reports.map((row) => (
                <tr key={row._id}>
                  <td className="px-4 py-3">{row.workDate ? new Date(row.workDate).toLocaleDateString("en-IN") : "—"}</td>
                  <td className="px-4 py-3">{row.employee?.name || "—"}</td>
                  <td className="px-4 py-3">
                    <p>{row.task?.title || "—"}</p>
                    <p className="text-xs text-slate-500">{row.workDescription || ""}</p>
                  </td>
                  <td className="px-4 py-3">{row.status === "APPROVED" ? row.approvedCompleted : row.submittedCompleted}</td>
                  <td className="px-4 py-3">
                    <span className={cn(
                      "rounded-full px-2 py-0.5 text-xs font-semibold",
                      row.status === "APPROVED" ? "bg-emerald-50 text-emerald-800" : row.status === "REJECTED" ? "bg-red-50 text-red-700" : "bg-amber-50 text-amber-800"
                    )}>{row.status}</span>
                  </td>
                  <td className="px-4 py-3 text-right">
                    {canReview && row.status === "SUBMITTED" && (
                      <div className="flex justify-end gap-2">
                        <Button type="button" size="sm" onClick={() => review(row._id, "APPROVED")}>Approve</Button>
                        <Button type="button" size="sm" variant="outline" onClick={() => review(row._id, "REJECTED")}>Reject</Button>
                      </div>
                    )}
                    {canReview && row.status === "APPROVED" && (
                      <div className="flex justify-end gap-2">
                        <Button type="button" size="sm" variant="outline" onClick={() => review(row._id, "REJECTED")}>Reject</Button>
                      </div>
                    )}
                    {canReview && row.status === "REJECTED" && (
                      <div className="flex justify-end gap-2">
                        <Button type="button" size="sm" onClick={() => review(row._id, "APPROVED")}>Approve</Button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
              {!reports.length && (
                <tr><td colSpan={6} className="px-4 py-6 text-center text-slate-500">No daily reports yet.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {tab === "activity" && (
        <ul className="space-y-2 rounded-xl border border-slate-200 bg-white p-4">
          {activity.map((row, index) => (
            <li key={`${row.at}-${index}`} className="border-b border-slate-50 py-2 text-sm last:border-0">
              <p className="font-medium text-[#26364A]">{row.scope}: {row.label} — {row.action}</p>
              <p className="text-xs text-slate-500">{row.at ? new Date(row.at).toLocaleString("en-IN") : ""} {row.note ? `· ${row.note}` : ""}</p>
            </li>
          ))}
          {!activity.length && <li className="text-sm text-slate-500">No activity yet.</li>}
        </ul>
      )}
    </div>
  );
}
