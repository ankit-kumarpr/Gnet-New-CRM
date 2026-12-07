const assert = require("assert");
const {
    clamp100,
    taskProgressPercent,
    weightedAverage,
    serviceProgressFromTasks,
    projectProgressFromServices,
} = require("../utils/projectProgress");

assert.strictEqual(clamp100(120), 100);
assert.strictEqual(clamp100(-5), 0);
assert.strictEqual(clamp100(33.333), 33.33);

assert.strictEqual(taskProgressPercent({ workType: "QUANTITY", approvedDone: 5, target: 10 }), 50);
assert.strictEqual(taskProgressPercent({ workType: "QUANTITY", approvedDone: 15, target: 10 }), 100);
assert.strictEqual(taskProgressPercent({ workType: "PERCENTAGE", approvedDone: 80, target: 100 }), 80);
assert.strictEqual(taskProgressPercent({ workType: "PERCENTAGE", approvedDone: 150, target: 100 }), 100);

assert.strictEqual(
    weightedAverage([
        { weight: 1, progress: 100 },
        { weight: 1, progress: 0 },
    ]),
    50
);
assert.strictEqual(
    weightedAverage([
        { weight: 2, progress: 100 },
        { weight: 1, progress: 0 },
    ]),
    clamp100(200 / 3)
);

const servicePct = serviceProgressFromTasks([
    { workType: "QUANTITY", approvedDone: 5, target: 10, weight: 1 },
    { workType: "QUANTITY", approvedDone: 10, target: 10, weight: 1 },
]);
assert.strictEqual(servicePct, 75);

const projectPct = projectProgressFromServices([
    { weight: 1, approvedProgress: 50 },
    { weight: 1, approvedProgress: 100 },
]);
assert.strictEqual(projectPct, 75);

console.log("projectProgress.test.js: all assertions passed");
