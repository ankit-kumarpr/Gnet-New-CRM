import { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import toast from "react-hot-toast";
import { Button } from "../../components/ui/Button";
import { Input } from "../../components/ui/Input";
import api from "../../services/api";
import { useAuth } from "../../context/AuthContext";
import { cn } from "../../utils/cn";
import {
  monthStartInput,
  selectClass,
  todayInput,
  useCanSeeTodoReports,
} from "./todoReportShared";

export function TodoProgressByProjectReport() {
  const { hasPermission, user } = useAuth();
  const canSeeAll = useCanSeeTodoReports(user, hasPermission);

  const [from, setFrom] = useState(monthStartInput());
  const [to, setTo] = useState(todayInput());
  const [assignee, setAssignee] = useState("");
  const [project, setProject] = useState("");
  const [employees, setEmployees] = useState([]);
  const [projects, setProjects] = useState([]);
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);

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
    try {
      setLoading(true);
      const params = { from: from || undefined, to: to || undefined };
      if (assignee) params.assignee = assignee;
      if (project) params.project = project;
      const res = await api.get("/admin/daily-tasks/progress", { params });
      setRows(res.data.data?.byEmployeeProject || []);
    } catch (error) {
      toast.error(error.response?.data?.message || "Could not load report");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [from, to, assignee, project, canSeeAll]);

  if (!canSeeAll) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-slate-500">
        Only admin can view this report.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#26364A]">Employee × project %</h1>
          <p className="mt-1 text-sm text-[#718096]">
            Per employee, per project: todos + work lines completion %.
          </p>
        </div>
        <Button type="button" variant="outline" onClick={load} disabled={loading}>
          <RefreshCw className={cn("mr-2 h-4 w-4", loading && "animate-spin")} />
          Refresh
        </Button>
      </div>

      <div className="grid gap-3 rounded-[10px] border border-[#E5EAF1] bg-white p-4 shadow-sm sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <label className="mb-1 block text-xs font-medium text-[#718096]">From</label>
          <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-[#718096]">To</label>
          <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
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
        <div>
          <label className="mb-1 block text-xs font-medium text-[#718096]">Employee</label>
          <select className={selectClass} value={assignee} onChange={(e) => setAssignee(e.target.value)}>
            <option value="">All employees</option>
            {employees.map((person) => (
              <option key={person._id} value={person._id}>{person.name}</option>
            ))}
          </select>
        </div>
      </div>

      <div className="overflow-hidden rounded-[10px] border border-[#E5EAF1] bg-white shadow-sm">
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-[#E5EAF1] text-left">
            <thead className="bg-[#F7F9FC] text-xs font-semibold uppercase tracking-wide text-[#718096]">
              <tr>
                <th className="px-4 py-3">Employee</th>
                <th className="px-4 py-3">Project</th>
                <th className="px-4 py-3">Todos</th>
                <th className="px-4 py-3">Work lines</th>
                <th className="px-4 py-3">%</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5EAF1]">
              {loading ? (
                <tr><td colSpan={5} className="px-4 py-8 text-center text-sm text-[#718096]">Loading...</td></tr>
              ) : rows.length === 0 ? (
                <tr><td colSpan={5} className="px-4 py-8 text-center text-sm text-[#718096]">No data</td></tr>
              ) : (
                rows.map((row) => (
                  <tr key={`${row.employeeId}-${row.projectId}`}>
                    <td className="px-4 py-3 text-sm font-medium text-slate-900">{row.employeeName}</td>
                    <td className="px-4 py-3 text-sm text-slate-700">{row.projectName}</td>
                    <td className="px-4 py-3 text-sm text-slate-700">{row.todosDone}/{row.todosTotal} ({row.todosPercent}%)</td>
                    <td className="px-4 py-3 text-sm text-slate-700">{row.workDone}/{row.workTotal} ({row.workPercent}%)</td>
                    <td className="px-4 py-3 text-sm font-semibold text-[#3569A8]">{row.percent}%</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
