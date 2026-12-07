const clamp100 = (value) => {
    const n = Number(value);
    if (!Number.isFinite(n) || n < 0) return 0;
    if (n > 100) return 100;
    return Math.round(n * 100) / 100;
};

const taskProgressPercent = ({ workType, approvedDone = 0, target = 0 }) => {
    const done = Math.max(0, Number(approvedDone) || 0);
    const type = String(workType || "QUANTITY").toUpperCase();
    if (type === "PERCENTAGE") {
        return clamp100(done);
    }
    const total = Math.max(0, Number(target) || 0);
    if (total <= 0) return done > 0 ? 100 : 0;
    return clamp100((done / total) * 100);
};

/** Weighted average of items with { weight, progress }. Equal weights if all zero/missing. */
const weightedAverage = (rows = []) => {
    if (!Array.isArray(rows) || !rows.length) return 0;
    let weightSum = 0;
    let acc = 0;
    for (const row of rows) {
        const w = Number(row.weight);
        const weight = Number.isFinite(w) && w > 0 ? w : 0;
        weightSum += weight;
        acc += weight * clamp100(row.progress);
    }
    if (weightSum <= 0) {
        const equal = rows.reduce((sum, row) => sum + clamp100(row.progress), 0) / rows.length;
        return clamp100(equal);
    }
    return clamp100(acc / weightSum);
};

const serviceProgressFromTasks = (tasks = []) => weightedAverage(
    (tasks || []).map((task) => ({
        weight: task.weight,
        progress: taskProgressPercent({
            workType: task.workType,
            approvedDone: task.approvedDone,
            target: task.target,
        }),
    }))
);

const projectProgressFromServices = (services = []) => weightedAverage(
    (services || []).map((svc) => ({
        weight: svc.weight,
        progress: clamp100(svc.approvedProgress),
    }))
);

module.exports = {
    clamp100,
    taskProgressPercent,
    weightedAverage,
    serviceProgressFromTasks,
    projectProgressFromServices,
};
