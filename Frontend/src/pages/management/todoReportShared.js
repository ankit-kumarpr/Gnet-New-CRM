export const selectClass =
  "h-10 w-full rounded-[6px] border border-[#E5EAF1] bg-white px-3 py-2 text-sm focus:border-[#3569A8] focus:outline-none focus:ring-2 focus:ring-[#3569A8]/20";

export const todayInput = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

export const monthStartInput = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
};

export const statusClass = (status) => {
  if (status === "DONE") return "bg-[#16A36A]/12 text-[#16A36A]";
  if (status === "PARTIAL") return "bg-amber-100 text-amber-900";
  if (status === "HOLD") return "bg-orange-100 text-orange-800";
  return "bg-slate-100 text-slate-700";
};

export const statusLabel = (status) => {
  if (status === "DONE") return "Done";
  if (status === "PARTIAL") return "Partial";
  if (status === "HOLD") return "Hold";
  return "Pending";
};

export const useCanSeeTodoReports = (user, hasPermission) => (
  String(user?.userType || "").toUpperCase() === "ADMIN" || hasPermission("MANAGE_DAILY_TASKS")
);

export const useCanSeeEveningSummary = (user, hasPermission) => (
  String(user?.userType || "").toUpperCase() === "ADMIN"
  || hasPermission("MANAGE_DAILY_TASKS")
  || hasPermission("EDIT_DAILY_TASKS")
  || hasPermission("VIEW_DAILY_TASKS")
);
