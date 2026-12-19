import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import toast from "react-hot-toast";
import { Button } from "../../components/ui/Button";
import { Input } from "../../components/ui/Input";
import { Pager } from "../../components/ui/Pager";
import api from "../../services/api";
import { useAuth } from "../../context/AuthContext";
import { formatDate, formatTime12, istTimeParts, toDateInput } from "./leadOptions";

const todayInput = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

const selectClass = "h-11 w-full rounded-md border border-slate-300 bg-white px-3 text-sm focus:border-transparent focus:outline-none focus:ring-2 focus:ring-[#3569A8]";

const shotTime = (shot) => (shot?.at ? formatTime12(shot.at) : "—");

const empty12 = () => ({ hour: "", minute: "", period: "AM" });

const fromShot = (shot) => {
  if (!shot?.at) return empty12();
  const parts = istTimeParts(shot.at);
  if (!parts) return empty12();
  let hour = parts.hour;
  const period = hour >= 12 ? "PM" : "AM";
  hour %= 12;
  if (hour === 0) hour = 12;
  return {
    hour: String(hour),
    minute: parts.minute,
    period,
  };
};

const blankAdminForm = () => ({
  employee: "",
  date: todayInput(),
  punchIn: empty12(),
  punchOut: empty12(),
  clearPunchOut: false,
});

const to24HourTime = (parts) => {
  if (!parts?.hour || parts.minute === "") return "";
  let hour = Number(parts.hour);
  const minute = String(parts.minute).padStart(2, "0");
  if (!Number.isFinite(hour) || hour < 1 || hour > 12) return "";
  if (parts.period === "AM") hour = hour === 12 ? 0 : hour;
  else hour = hour === 12 ? 12 : hour + 12;
  return `${String(hour).padStart(2, "0")}:${minute}`;
};

function Time12Field({ label, value, onChange, disabled }) {
  const setPart = (key, next) => onChange({ ...value, [key]: next });
  return (
    <div>
      <label className="mb-1 block text-xs font-medium text-slate-500">{label}</label>
      <div className="grid grid-cols-[1fr_1fr_auto] gap-1.5">
        <select className={selectClass} value={value.hour} onChange={(e) => setPart("hour", e.target.value)} disabled={disabled}>
          <option value="">Hour</option>
          {Array.from({ length: 12 }, (_, i) => String(i + 1)).map((hour) => (
            <option key={hour} value={hour}>{hour}</option>
          ))}
        </select>
        <select className={selectClass} value={value.minute} onChange={(e) => setPart("minute", e.target.value)} disabled={disabled}>
          <option value="">Min</option>
          {Array.from({ length: 60 }, (_, i) => String(i).padStart(2, "0")).map((minute) => (
            <option key={minute} value={minute}>{minute}</option>
          ))}
        </select>
        <select className={selectClass} value={value.period} onChange={(e) => setPart("period", e.target.value)} disabled={disabled}>
          <option value="AM">AM</option>
          <option value="PM">PM</option>
        </select>
      </div>
    </div>
  );
}

const ShotCell = ({ shot }) => (
  <div className="flex items-center gap-2">
    {shot?.photoUrl ? (
      <a href={shot.photoUrl} target="_blank" rel="noreferrer" className="shrink-0">
        <img src={shot.photoUrl} alt="" className="h-9 w-9 rounded-md object-cover ring-1 ring-slate-200" />
      </a>
    ) : null}
    <span>{shotTime(shot)}</span>
  </div>
);

export function AttendanceReport() {
  const { hasPermission, user } = useAuth();
  const canSeeAll = hasPermission(["VIEW_ALL_ATTENDANCE", "MANAGE_ATTENDANCE"]);
  const canSeeTeam = hasPermission(["VIEW_TEAM_ATTENDANCE", "VIEW_ALL_ATTENDANCE", "MANAGE_ATTENDANCE"]);
  const canPickPeople = canSeeAll || canSeeTeam;
  const canAdminPunch =
    String(user?.userType || "").toUpperCase() === "ADMIN" || hasPermission("MANAGE_ATTENDANCE");
  const [adminForm, setAdminForm] = useState(blankAdminForm);
  const [adminSaving, setAdminSaving] = useState(false);
  const [editingId, setEditingId] = useState("");
  const [hadPunchOut, setHadPunchOut] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const adminFormRef = useRef(null);
  const [params, setParams] = useSearchParams();
  const from = params.get("from") || "";
  const to = params.get("to") || "";
  const employee = params.get("employee") || "";
  const status = params.get("status") || "";
  const asked = params.get("scope") || "";
  const scope = asked === "mine"
    ? "mine"
    : asked === "team" && canSeeTeam
      ? "team"
      : canSeeAll
        ? "all"
        : canSeeTeam
          ? "team"
          : "mine";
  const page = Math.max(parseInt(params.get("page") || "1", 10) || 1, 1);
  const limit = Math.min(Math.max(parseInt(params.get("limit") || "10", 10) || 10, 1), 100);
  const [payload, setPayload] = useState(null);
  const [people, setPeople] = useState([]);
  const [loading, setLoading] = useState(true);

  const setQuery = (patch, resetPage = true) => {
    const next = new URLSearchParams(params);
    Object.entries(patch).forEach(([key, value]) => {
      if (value === "" || value == null) next.delete(key);
      else next.set(key, String(value));
    });
    if (resetPage) next.delete("page");
    setParams(next);
  };

  useEffect(() => {
    if (!canPickPeople && !canAdminPunch) return undefined;
    let cancelled = false;
    api.get("/admin/attendance/employees")
      .then((res) => { if (!cancelled) setPeople(res.data.data || []); })
      .catch(() => { if (!cancelled) toast.error("Failed to load employees"); });
    return () => { cancelled = true; };
  }, [canPickPeople, canAdminPunch]);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        setLoading(true);
        const res = await api.get("/admin/attendance", {
          params: {
            from,
            to,
            employee: scope === "mine" ? "" : employee,
            status,
            scope,
            page,
            limit,
          },
        });
        if (!cancelled) setPayload(res.data);
      } catch (error) {
        if (!cancelled) toast.error(error.response?.data?.message || "Failed to load the attendance report");
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    load();
    return () => { cancelled = true; };
  }, [from, to, employee, status, scope, page, limit, reloadKey]);

  const resetAdminForm = () => {
    setEditingId("");
    setHadPunchOut(false);
    setAdminForm(blankAdminForm());
  };

  const startEdit = (row) => {
    setEditingId(String(row._id));
    setHadPunchOut(Boolean(row.punchOut?.at));
    setAdminForm({
      employee: String(row.user?._id || ""),
      date: toDateInput(row.date) || todayInput(),
      punchIn: fromShot(row.punchIn),
      punchOut: fromShot(row.punchOut),
      clearPunchOut: false,
    });
    adminFormRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const saveAdminPunch = async (event) => {
    event.preventDefault();
    if (!adminForm.employee) return toast.error("Select an employee");
    if (!adminForm.date) return toast.error("Select a date");
    const punchInTime = to24HourTime(adminForm.punchIn);
    const punchOutTime = adminForm.clearPunchOut ? "" : to24HourTime(adminForm.punchOut);
    if (!punchInTime && !punchOutTime && !adminForm.clearPunchOut) {
      return toast.error("Enter punch in time or punch out time");
    }
    try {
      setAdminSaving(true);
      await api.post("/admin/attendance/admin-punch", {
        employee: adminForm.employee,
        date: adminForm.date,
        punchInTime,
        punchOutTime,
        clearPunchOut: Boolean(adminForm.clearPunchOut),
      });
      toast.success(editingId ? "Attendance updated" : "Attendance saved");
      resetAdminForm();
      setReloadKey((value) => value + 1);
    } catch (error) {
      toast.error(error.response?.data?.message || "Could not save attendance");
    } finally {
      setAdminSaving(false);
    }
  };

  const rows = payload?.data || [];
  const showPeople = scope === "all" || scope === "team";

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Attendance report</h1>
        <p className="mt-1 text-sm text-slate-500">
          {scope === "all"
            ? "Every employee's punch in and punch out. Filters stay in the page address."
            : scope === "team"
              ? "Your team's punch in and punch out. Filters stay in the page address."
              : "Your punch in and punch out. Filters stay in the page address."}
        </p>
      </div>

      {canAdminPunch && (
        <form ref={adminFormRef} onSubmit={saveAdminPunch} className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">{editingId ? "Edit attendance" : "Admin punch"}</h2>
            <p className="mt-1 text-sm text-slate-500">
              {editingId
                ? "Change this employee's punch in / punch out in 12-hour time, including past dates."
                : "Set punch in / punch out for any employee, including past dates, in 12-hour time."}
            </p>
          </div>
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-500">Employee *</label>
              <select
                className={selectClass}
                value={adminForm.employee}
                onChange={(event) => setAdminForm((current) => ({ ...current, employee: event.target.value }))}
                disabled={adminSaving || Boolean(editingId)}
              >
                <option value="">Select employee</option>
                {people.map((person) => (
                  <option key={person._id} value={person._id}>{person.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-500">Date *</label>
              <Input
                type="date"
                max={todayInput()}
                value={adminForm.date}
                onChange={(event) => setAdminForm((current) => ({ ...current, date: event.target.value }))}
                disabled={adminSaving || Boolean(editingId)}
              />
            </div>
            <Time12Field
              label="Punch in time"
              value={adminForm.punchIn}
              onChange={(punchIn) => setAdminForm((current) => ({ ...current, punchIn }))}
              disabled={adminSaving}
            />
            <Time12Field
              label="Punch out time"
              value={adminForm.punchOut}
              onChange={(punchOut) => setAdminForm((current) => ({ ...current, punchOut, clearPunchOut: false }))}
              disabled={adminSaving || adminForm.clearPunchOut}
            />
            <div className="flex flex-col justify-end gap-2">
              {editingId && hadPunchOut && (
                <label className="flex items-center gap-2 text-sm text-slate-700">
                  <input
                    type="checkbox"
                    checked={adminForm.clearPunchOut}
                    onChange={(event) => setAdminForm((current) => ({
                      ...current,
                      clearPunchOut: event.target.checked,
                      punchOut: event.target.checked ? empty12() : current.punchOut,
                    }))}
                    disabled={adminSaving}
                  />
                  Clear punch out
                </label>
              )}
              <div className="flex gap-2">
                <Button type="submit" className="w-full" disabled={adminSaving}>
                  {adminSaving ? "Saving..." : editingId ? "Update punch" : "Save punch"}
                </Button>
                {editingId && (
                  <Button type="button" variant="outline" disabled={adminSaving} onClick={resetAdminForm}>
                    Cancel
                  </Button>
                )}
              </div>
            </div>
          </div>
        </form>
      )}

      <div className="grid gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm md:grid-cols-2 xl:grid-cols-4">
        {canPickPeople && (
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500" htmlFor="attendance-scope">Report</label>
            <select
              id="attendance-scope"
              className={selectClass}
              value={scope}
              onChange={(event) => setQuery({ scope: event.target.value, employee: "" })}
            >
              {canSeeAll && <option value="all">Everyone</option>}
              {canSeeTeam && <option value="team">My team</option>}
              <option value="mine">My attendance</option>
            </select>
          </div>
        )}
        {showPeople && (
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500" htmlFor="attendance-employee">Employee</label>
            <select id="attendance-employee" className={selectClass} value={employee} onChange={(event) => setQuery({ employee: event.target.value })}>
              <option value="">All</option>
              {people.map((person) => <option key={person._id} value={person._id}>{person.name}</option>)}
            </select>
          </div>
        )}
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-500" htmlFor="attendance-status">Punch</label>
          <select id="attendance-status" className={selectClass} value={status} onChange={(event) => setQuery({ status: event.target.value })}>
            <option value="">All</option>
            <option value="open">Punch in only</option>
            <option value="closed">Completed</option>
          </select>
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-500" htmlFor="attendance-from">From</label>
          <Input id="attendance-from" type="date" value={from} onChange={(event) => setQuery({ from: event.target.value })} />
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-500" htmlFor="attendance-to">To</label>
          <Input id="attendance-to" type="date" value={to} onChange={(event) => setQuery({ to: event.target.value })} />
        </div>
      </div>

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200">
            <thead className="bg-slate-50">
              <tr>
                <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">Date</th>
                {showPeople && <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">Employee</th>}
                <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">Punch in</th>
                <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">Punch out</th>
                <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">Hours</th>
                {canAdminPunch && <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">Action</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr><td colSpan={(showPeople ? 5 : 4) + (canAdminPunch ? 1 : 0)} className="px-4 py-8 text-center text-sm text-slate-500">Loading...</td></tr>
              ) : rows.length === 0 ? (
                <tr><td colSpan={(showPeople ? 5 : 4) + (canAdminPunch ? 1 : 0)} className="px-4 py-8 text-center text-sm text-slate-500">No records.</td></tr>
              ) : rows.map((row) => (
                <tr key={row._id} className={editingId === String(row._id) ? "bg-[#EAF1FA]" : undefined}>
                  <td className="whitespace-nowrap px-4 py-3 text-sm text-slate-800">{formatDate(row.date)}</td>
                  {showPeople && (
                    <td className="px-4 py-3 text-sm text-slate-800">
                      {row.user?.name || "—"}
                      {row.user?.employeeId ? ` (${row.user.employeeId})` : ""}
                    </td>
                  )}
                  <td className="whitespace-nowrap px-4 py-3 text-sm text-slate-700"><ShotCell shot={row.punchIn} /></td>
                  <td className="whitespace-nowrap px-4 py-3 text-sm text-slate-700"><ShotCell shot={row.punchOut} /></td>
                  <td className="whitespace-nowrap px-4 py-3 text-sm text-slate-700">{row.hours || "—"}</td>
                  {canAdminPunch && (
                    <td className="whitespace-nowrap px-4 py-3 text-sm">
                      <Button type="button" variant="outline" size="sm" disabled={adminSaving} onClick={() => startEdit(row)}>
                        Edit
                      </Button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Pager
          page={page}
          pages={payload?.pagination?.pages || 1}
          total={payload?.pagination?.total || 0}
          limit={limit}
          onPage={(next) => setQuery({ page: next }, false)}
          onLimit={(value) => setQuery({ limit: value })}
        />
      </div>
    </div>
  );
}
