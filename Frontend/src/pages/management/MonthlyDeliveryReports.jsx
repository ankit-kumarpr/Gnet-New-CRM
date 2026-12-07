import { useState } from "react";
import toast from "react-hot-toast";
import { Button } from "../../components/ui/Button";
import { Input } from "../../components/ui/Input";
import api from "../../services/api";

const monthDefault = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
};

export function MonthlyDeliveryReports() {
  const [month, setMonth] = useState(monthDefault());
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(false);

  const load = async ({ freeze = false } = {}) => {
    try {
      setLoading(true);
      const res = await api.get("/admin/project-delivery/monthly", {
        params: { month, live: freeze ? undefined : "1", freeze: freeze ? "1" : undefined },
      });
      setRows(res.data.data || []);
      toast.success(freeze ? "Snapshot frozen" : "Report loaded");
    } catch (error) {
      toast.error(error.response?.data?.message || "Could not load monthly report");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-[#26364A]">Monthly delivery reports</h1>
        <p className="mt-1 text-sm text-slate-500">Service-wise progress, tasks, approved quantity, overdue and rejected reports. Freeze to keep historical months stable.</p>
      </div>
      <div className="flex flex-wrap items-end gap-3 rounded-xl border border-slate-200 bg-white p-4">
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-600">Month</label>
          <Input type="month" value={month} onChange={(e) => setMonth(e.target.value)} />
        </div>
        <Button type="button" onClick={() => load()} disabled={loading}>{loading ? "Loading..." : "Load live"}</Button>
        <Button type="button" variant="outline" onClick={() => load({ freeze: true })} disabled={loading}>Freeze snapshot</Button>
      </div>

      <div className="space-y-4">
        {rows.map((row) => (
          <section key={`${row.project}-${row.periodKey}`} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold text-[#26364A]">{row.projectName || row.project}</h2>
                <p className="text-xs text-slate-500">{row.clientName || "Client"} · {row.periodKey}</p>
              </div>
              <p className="text-lg font-semibold">{Math.round(row.projectApprovedProgress || 0)}%</p>
            </div>
            <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-4">
              <div><dt className="text-xs text-slate-500">Tasks</dt><dd>{row.totals?.tasks || 0}</dd></div>
              <div><dt className="text-xs text-slate-500">Completed</dt><dd>{row.totals?.completedTasks || 0}</dd></div>
              <div><dt className="text-xs text-slate-500">Overdue</dt><dd>{row.totals?.overdueTasks || 0}</dd></div>
              <div><dt className="text-xs text-slate-500">Rejected reports</dt><dd>{row.totals?.rejectedReports || 0}</dd></div>
            </dl>
            <ul className="mt-3 divide-y divide-slate-100 text-sm">
              {(row.services || []).map((svc) => (
                <li key={String(svc.projectService)} className="flex flex-wrap justify-between gap-2 py-2">
                  <span>{svc.serviceName || "Service"} · {svc.employeeName || "—"}</span>
                  <span>{Math.round(svc.approvedProgress || 0)}% · qty {svc.approvedQuantity || 0}</span>
                </li>
              ))}
            </ul>
          </section>
        ))}
        {!rows.length && !loading && <p className="text-sm text-slate-500">No data for this month yet.</p>}
      </div>
    </div>
  );
}
