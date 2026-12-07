/**
 * Backup project-delivery related collections to local JSON (no mongodump required).
 * Does not mutate the database. Does not print credentials.
 *
 * Usage: node scripts/backupDeliveryCollections.js
 */
require("dotenv").config();
const fs = require("fs");
const path = require("path");
const mongoose = require("mongoose");

const COLLECTIONS = [
    "projects",
    "clientworkplans",
    "dailytasks",
    "clienteveningreports",
    "projectservices",
    "projecttasks",
    "projectdailyreports",
    "projectprogresssnapshots",
];

const main = async () => {
    const uri = process.env.MONGOURL || process.env.MONGO_URI || process.env.MONGODB_URI;
    if (!uri) throw new Error("MONGOURL / MONGO_URI is not set");

    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const dir = path.join(__dirname, "..", "backups", `delivery-${stamp}`);
    fs.mkdirSync(dir, { recursive: true });

    await mongoose.connect(uri);
    const db = mongoose.connection.db;
    const manifest = {
        createdAt: new Date().toISOString(),
        databaseName: db.databaseName,
        collections: [],
    };

    for (const name of COLLECTIONS) {
        const exists = (await db.listCollections({ name }).toArray()).length > 0;
        if (!exists) {
            manifest.collections.push({ name, exists: false, count: 0, file: null });
            continue;
        }
        const rows = await db.collection(name).find({}).toArray();
        const file = `${name}.json`;
        const full = path.join(dir, file);
        fs.writeFileSync(full, JSON.stringify(rows, null, 2), "utf8");
        const stat = fs.statSync(full);
        // verify readable
        const parsed = JSON.parse(fs.readFileSync(full, "utf8"));
        if (!Array.isArray(parsed) || parsed.length !== rows.length) {
            throw new Error(`Backup verify failed for ${name}`);
        }
        manifest.collections.push({
            name,
            exists: true,
            count: rows.length,
            file,
            bytes: stat.size,
        });
    }

    const manifestPath = path.join(dir, "manifest.json");
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), "utf8");
    JSON.parse(fs.readFileSync(manifestPath, "utf8"));

    await mongoose.disconnect();
    console.log(JSON.stringify({
        ok: true,
        backupDir: dir,
        databaseName: manifest.databaseName,
        collections: manifest.collections.map((c) => ({
            name: c.name,
            exists: c.exists,
            count: c.count,
            bytes: c.bytes || 0,
        })),
    }, null, 2));
};

main().catch((error) => {
    console.error(JSON.stringify({ ok: false, error: error.message }));
    process.exit(1);
});
