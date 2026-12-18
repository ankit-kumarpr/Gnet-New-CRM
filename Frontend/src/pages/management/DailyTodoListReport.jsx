import { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import toast from "react-hot-toast";
import { Button } from "../../components/ui/Button";
import { Input } from "../../components/ui/Input";
import { Pager } from "../../components/ui/Pager";
import api from "../../services/api";
import { useAuth } from "../../context/AuthContext";
import { cn } from "../../utils/cn";
import { formatDate } from "./projectOptions";
import {
  monthStartInput,
  selectClass,
  statusClass,
  statusLabel,
  todayInput,
  useCanSeeTodoReports,
} from "./todoReportShared";

export function DailyTodoListReport() {
  const { hasPermission, user } = useAuth();
  const canSeeAll = useCanSeeTodoReports(user, hasPermission);

  const [from, setFrom] = useState(monthStartInput());
  const [to, setTo] = useState(todayInput());
  const [assignee, setAssignee] = useState("");
  const [project, setProject] = useState("");
  const [status, setStatus] = useState("");
  const [employees, setEmployees] = useState([]);
  const [projects, setProjects] = useState([]);
  const [tasks, setTasks] = useState([]);
  const [counts, setCounts] = useState({});
  const [pagination, setPagination] = useState({ total: 0, page: 1, pages: 1, limit: 20 });
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(20);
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
      const params = { from: from || undefined, to: to || undefined, limit, page };
      if (assignee) params.assignee = assignee;
      if (project) params.project = project;
      if (status) params.status = status;
      const res = await api.get("/admin/daily-tasks/list", { params });
      setTasks(res.data.data || []);
      setCounts(res.data.counts || {});
      setPagination(res.data.pagination || { total: 0, page: 1, pages: 1, limit });
    } catch (error) {
      toast.error(error.response?.data?.message || "Could not load todo list");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [from, to, assignee, project, status, page, limit, canSeeAll]);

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
          <h1 className="text-2xl font-semibold tracking-tight text-[#26364A]">Todo list report</h1>
          <p className="mt-1 text-sm text-[#718096]">Date range, project, employee, and status filters.</p>
        </div>
        <Button type="button" variant="outline" onClick={load} disabled={loading}>
          <RefreshCw className={cn("mr-2 h-4 w-4", loading && "animate-spin")} />
          Refresh
        </Button>
      </div>

      <div className="grid gap-3 rounded-[10px] border border-[#E5EAF1] bg-white p-4 shadow-sm sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        <div>
          <label className="mb-1 block text-xs font-medium text-[#718096]">From</label>
          <Input type="date" value={from} onChange={(e) => { setFrom(e.target.value); setPage(1); }} />
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-[#718096]">To</label>
          <Input type="date" value={to} onChange={(e) => { setTo(e.target.value); setPage(1); }} />
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-[#718096]">Project</label>
          <select className={selectClass} value={project} onChange={(e) => { setProject(e.target.value); setPage(1); }}>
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
          <select className={selectClass} value={assignee} onChange={(e) => { setAssignee(e.target.value); setPage(1); }}>
            <option value="">All employees</option>
            {employees.map((person) => (
              <option key={person._id} value={person._id}>{person.name}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-[#718096]">Status</label>
          <select className={selectClass} value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
            <option value="">All statuses</option>
            <option value="PENDING">Pending</option>
            <option value="DONE">Done</option>
            <option value="PARTIAL">Partial</option>
            <option value="HOLD">Hold</option>
          </select>
        </div>
        <div className="flex flex-wrap items-end gap-2 text-xs">
          <span className="rounded-[6px] bg-slate-100 px-2.5 py-1 font-medium text-slate-700">All {counts.ALL || 0}</span>
          <span className="rounded-[6px] bg-slate-100 px-2.5 py-1 font-medium text-slate-700">Pending {counts.PENDING || 0}</span>
          <span className="rounded-[6px] bg-[#16A36A]/12 px-2.5 py-1 font-medium text-[#16A36A]">Done {counts.DONE || 0}</span>
        </div>
      </div>

      <div className="overflow-hidden rounded-[10px] border border-[#E5EAF1] bg-white shadow-sm">
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-[#E5EAF1] text-left">
            <thead className="bg-[#F7F9FC] text-xs font-semibold uppercase tracking-wide text-[#718096]">
              <tr>
                <th className="px-4 py-3">Date</th>
                <th className="px-4 py-3">Employee</th>
                <th className="px-4 py-3">Client / Project</th>
                <th className="px-4 py-3">Service</th>
                <th className="px-4 py-3">Todo</th>
                <th className="px-4 py-3">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5EAF1]">
              {loading ? (
                <tr><td colSpan={6} className="px-4 py-8 text-center text-sm text-[#718096]">Loading...</td></tr>
              ) : tasks.length === 0 ? (
                <tr><td colSpan={6} className="px-4 py-8 text-center text-sm text-[#718096]">No todos in this range.</td></tr>
              ) : (
                tasks.map((task) => (
                  <tr key={task._id} className="align-top">
                    <td className="whitespace-nowrap px-4 py-3 text-sm text-slate-700">{formatDate(task.date)}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-sm font-medium text-slate-900">{task.assignee?.name || "—"}</td>
                    <td className="px-4 py-3 text-sm text-slate-700">
                      <div>{task.client?.name || task.clientName || "—"}</div>
                      <div className="text-xs text-[#718096]">{task.project?.name || task.projectName || ""}</div>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-sm text-slate-700">
                      {task.serviceName || task.service?.name || "—"}
                    </td>
                    <td className="px-4 py-3 text-sm text-slate-800">
                      <div className="font-medium">{task.title}</div>
                      {task.work && task.work !== task.title ? (
                        <div className="mt-0.5 text-xs text-[#718096]">{task.work}</div>
                      ) : null}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3">
                      <span className={cn("rounded-[6px] px-2 py-0.5 text-[11px] font-semibold", statusClass(task.status))}>
                        {statusLabel(task.status)}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <Pager
          page={pagination.page || page}
          pages={pagination.pages || 1}
          total={pagination.total || 0}
          limit={limit}
          onPage={setPage}
          onLimit={(value) => { setLimit(value); setPage(1); }}
        />
      </div>
    </div>
  );
}
