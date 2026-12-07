import { useEffect, useState } from "react";
import toast from "react-hot-toast";
import { Button } from "../../components/ui/Button";
import { Input } from "../../components/ui/Input";
import api from "../../services/api";
import { cn } from "../../utils/cn";

const todayInput = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

export function DeliveryEveningCombined() {
  const [date, setDate] = useState(todayInput());
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(false);
  const [savingId, setSavingId] = useState("");

  const load = async () => {
    try {
      setLoading(true);
      const res = await api.get("/admin/project-delivery/evening-combined", {
        params: { date, includePending: "1" },
      });
      setRows(res.data.data || []);
    } catch (error) {
      toast.error(error.response?.data?.message || "Could not load combined reports");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  const review = async (reportId, decision) => {
    const remark = window.prompt(decision === "APPROVED" ? "Optional approval remark" : "Rejection remark") || "";
    if (decision === "REJECTED" && !remark.trim()) return toast.error("Remark required to reject");
    try {
      setSavingId(reportId);
      await api.post(`/admin/project-delivery/reports/${reportId}/review`, { decision, remark });
      toast.success(decision === "APPROVED" ? "Approved" : "Rejected");
      await load();
    } catch (error) {
      toast.error(error.response?.data?.message || "Review failed");
    } finally {
      setSavingId("");
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-[#26364A]">Delivery evening view</h1>
        <p className="mt-1 text-sm text-slate-500">
          Combined client + date view from task daily reports. Admin / RM can approve or reject pending lines here.
        </p>
      </div>
      <div className="flex flex-wrap items-end gap-3 rounded-xl border border-slate-200 bg-white p-4">
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-600">Date</label>
          <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </div>
        <Button type="button" onClick={load} disabled={loading}>{loading ? "Loading..." : "Refresh"}</Button>
      </div>
      <div className="space-y-4">
        {rows.map((group) => (
          <section key={group.client?._id || group.client} className="rounded-xl border border-slate-200 bg-white p-4">
            <h2 className="text-base font-semibold">{group.client?.name || "Client"}</h2>
            <ul className="mt-3 divide-y divide-slate-100 text-sm">
              {(group.items || []).map((item) => (
                <li key={item.reportId} className="flex flex-wrap items-start justify-between gap-3 py-2">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">{item.project?.name} · {item.service?.name} · {item.employee?.name}</p>
                    <p className="text-slate-600">{item.task?.title} — done {item.completedToday}</p>
                    {item.workDescription ? <p className="text-xs text-slate-500">{item.workDescription}</p> : null}
                    {item.remainingWork ? <p className="text-xs text-amber-700">Pending: {item.remainingWork}</p> : null}
                    <span className={cn(
                      "mt-1 inline-flex rounded-full px-2 py-0.5 text-xs font-semibold",
                      item.approvalStatus === "APPROVED" ? "bg-emerald-50 text-emerald-800" : item.approvalStatus === "REJECTED" ? "bg-red-50 text-red-700" : "bg-amber-50 text-amber-800"
                    )}>{item.approvalStatus}</span>
                  </div>
                  {item.canReview && item.approvalStatus === "SUBMITTED" && (
                    <div className="flex shrink-0 gap-2">
                      <Button type="button" size="sm" disabled={!!savingId} onClick={() => review(item.reportId, "APPROVED")}>
                        Approve
                      </Button>
                      <Button type="button" size="sm" variant="outline" disabled={!!savingId} onClick={() => review(item.reportId, "REJECTED")}>
                        Reject
                      </Button>
                    </div>
                  )}
                  {item.canReview && item.approvalStatus === "APPROVED" && (
                    <div className="flex shrink-0 gap-2">
                      <Button type="button" size="sm" variant="outline" disabled={!!savingId} onClick={() => review(item.reportId, "REJECTED")}>
                        Reject
                      </Button>
                    </div>
                  )}
                  {item.canReview && item.approvalStatus === "REJECTED" && (
                    <div className="flex shrink-0 gap-2">
                      <Button type="button" size="sm" disabled={!!savingId} onClick={() => review(item.reportId, "APPROVED")}>
                        Approve
                      </Button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </section>
        ))}
        {!rows.length && !loading && <p className="text-sm text-slate-500">No delivery reports for this date.</p>}
      </div>
    </div>
  );
}
