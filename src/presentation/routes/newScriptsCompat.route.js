const express = require("express");
const mongoose = require("mongoose");

const UrgentReport = require("../../infrastructure/models/UrgentReport");
const SubmitReportsQuickly = require("../../infrastructure/models/SubmitReportsQuickly");

const router = express.Router();
const REPORT_SOURCES = [
  { name: "UrgentReport", model: UrgentReport },
  { name: "SubmitReportsQuickly", model: SubmitReportsQuickly },
];

const normalizeReport = (report = {}) => {
  const doc =
    typeof report.toObject === "function" ? report.toObject() : { ...report };
  const id = doc._id ? String(doc._id) : doc.id ? String(doc.id) : "";
  return {
    ...doc,
    _id: id,
    id,
    asset_name: doc.asset_original_name || doc.asset_name || "",
  };
};

const isObjectId = (value) => mongoose.Types.ObjectId.isValid(String(value || ""));

const buildReportLookup = (value) => {
  const raw = String(value || "").trim();
  if (!raw) return null;
  return isObjectId(raw)
    ? { $or: [{ _id: raw }, { report_id: raw }] }
    : { report_id: raw };
};

const findReportByRecordId = async (recordId, lean = true) => {
  if (!isObjectId(recordId)) return null;
  for (const source of REPORT_SOURCES) {
    const query = source.model.findById(recordId);
    const report = lean ? await query.lean() : await query;
    if (report) return { source, report };
  }
  return null;
};

const findReportByAnyId = async (value, lean = true) => {
  const query = buildReportLookup(value);
  if (!query) return null;
  for (const source of REPORT_SOURCES) {
    const mongoQuery = source.model.findOne(query);
    const report = lean ? await mongoQuery.lean() : await mongoQuery;
    if (report) return { source, report };
  }
  return null;
};

const updateReportByRecordId = async (recordId, update, options = {}) => {
  if (!isObjectId(recordId)) return null;
  for (const source of REPORT_SOURCES) {
    const report = await source.model.findByIdAndUpdate(recordId, update, {
      new: true,
      ...options,
    }).lean();
    if (report) return { source, report };
  }
  return null;
};

const updateReportByAnyId = async (value, update, options = {}) => {
  const query = buildReportLookup(value);
  if (!query) return null;
  for (const source of REPORT_SOURCES) {
    const report = await source.model.findOneAndUpdate(query, update, {
      new: true,
      ...options,
    }).lean();
    if (report) return { source, report };
  }
  return null;
};

const normalizeStatusForSource = (sourceName, status) => {
  const raw = String(status || "").trim();
  if (!raw) return raw;
  return sourceName === "SubmitReportsQuickly" ? raw.toLowerCase() : raw.toUpperCase();
};

const computeStatusFromAssets = (report = {}, sourceName = "") => {
  const assets = Array.isArray(report.asset_data) ? report.asset_data : [];
  if (!assets.length) {
    return normalizeStatusForSource(sourceName, report.report_status || "incomplete");
  }

  const complete = assets.every((asset) => {
    const state = asset?.submitState ?? asset?.submit_state;
    return state === 1 || state === "1" || state === true;
  });

  return normalizeStatusForSource(sourceName, complete ? "complete" : "incomplete");
};

const sendNotFound = (res) =>
  res.status(404).json({ success: false, error: "Report not found" });

const sendBatchReports = async (req, res, batchId) => {
  try {
    const groups = await Promise.all(
      REPORT_SOURCES.map(async (source) => {
        const reports = await source.model
          .find({ batch_id: batchId })
          .sort({ asset_id: 1, createdAt: 1 })
          .lean();
        return reports.map((report) => ({
          ...normalizeReport(report),
          _collection: source.name,
        }));
      }),
    );
    const reports = groups.flat();

    return res.json({
      success: true,
      status: "success",
      batchId,
      reports,
    });
  } catch (err) {
    console.error("[new-scripts compat] batch error:", err);
    return res.status(500).json({ success: false, error: err.message });
  }
};

router.get("/batch/:batchId", async (req, res) => {
  return sendBatchReports(req, res, req.params.batchId);
});

router.get("/urgent-batch/:batchId", async (req, res) => {
  return sendBatchReports(req, res, req.params.batchId);
});

router.get("/report-id/:reportId", async (req, res) => {
  try {
    const query = buildReportLookup(req.params.reportId);
    if (!query) {
      return res.status(400).json({ success: false, error: "reportId is required" });
    }

    const found = await findReportByAnyId(req.params.reportId);
    if (!found) return sendNotFound(res);

    const normalized = normalizeReport(found.report);
    return res.json({
      success: true,
      status: "success",
      data: normalized,
      report: normalized,
      collection: found.source.name,
    });
  } catch (err) {
    console.error("[new-scripts compat] report-id error:", err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

router.get("/id/:recordId", async (req, res) => {
  try {
    const { recordId } = req.params;
    if (!isObjectId(recordId)) {
      return res.status(400).json({ success: false, error: "Invalid recordId" });
    }

    const found = await findReportByRecordId(recordId);
    if (!found) return sendNotFound(res);

    const normalized = normalizeReport(found.report);
    return res.json({
      success: true,
      status: "success",
      data: normalized,
      report: normalized,
      collection: found.source.name,
    });
  } catch (err) {
    console.error("[new-scripts compat] id error:", err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

const handleBulkByReportId = async (req, res) => {
  try {
    const ids = Array.isArray(req.body) ? req.body : req.body?.report_ids;
    const reportIds = (Array.isArray(ids) ? ids : [])
      .map((id) => String(id || "").trim())
      .filter(Boolean);

    const groups = reportIds.length
      ? await Promise.all(
          REPORT_SOURCES.map(async (source) => {
            const reports = await source.model
              .find({ report_id: { $in: reportIds } })
              .lean();
            return reports.map((report) => normalizeReport(report));
          }),
        )
      : [];

    return res.json({
      success: true,
      status: "success",
      reports: groups.flat(),
    });
  } catch (err) {
    console.error("[new-scripts compat] bulk report_id error:", err);
    return res.status(500).json({ success: false, error: err.message });
  }
};

router.get("/bulk/report_id", handleBulkByReportId);
router.post("/bulk/report_id", handleBulkByReportId);

const handleBulkById = async (req, res) => {
  try {
    const ids = Array.isArray(req.body)
      ? req.body
      : req.body?.record_ids || req.body?.ids || [];
    const objectIds = (Array.isArray(ids) ? ids : [])
      .map((id) => String(id || "").trim())
      .filter((id) => isObjectId(id));

    const groups = objectIds.length
      ? await Promise.all(
          REPORT_SOURCES.map(async (source) => {
            const reports = await source.model
              .find({ _id: { $in: objectIds } })
              .lean();
            return reports.map((report) => normalizeReport(report));
          }),
        )
      : [];

    return res.json({
      success: true,
      status: "success",
      reports: groups.flat(),
    });
  } catch (err) {
    console.error("[new-scripts compat] bulk error:", err);
    return res.status(500).json({ success: false, error: err.message });
  }
};

router.get("/bulk", handleBulkById);
router.post("/bulk", handleBulkById);

router.patch("/update-report-timestamp/:recordId", async (req, res) => {
  try {
    const { recordId } = req.params;
    const field = String(req.body?.type || "").trim();
    if (!isObjectId(recordId) || !field) {
      return res
        .status(400)
        .json({ success: false, error: "recordId and type are required" });
    }

    const allowed = new Set([
      "editStartTime",
      "editEndTime",
      "retryEditStartTime",
      "retryEditEndTime",
      "flowStartTime",
      "flowEndTime",
      "startSubmitTime",
      "endSubmitTime",
    ]);
    if (!allowed.has(field)) {
      return res.status(400).json({ success: false, error: "Invalid timestamp type" });
    }

    const found = await updateReportByRecordId(recordId, { $set: { [field]: new Date() } });
    if (!found) return sendNotFound(res);

    return res.json({
      success: true,
      status: "success",
      report: normalizeReport(found.report),
      collection: found.source.name,
    });
  } catch (err) {
    console.error("[new-scripts compat] update timestamp error:", err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

router.patch("/set-start-time-with-id/:recordId", async (req, res) => {
  try {
    const found = await updateReportByRecordId(req.params.recordId, {
      $set: { flowStartTime: new Date() },
    });
    if (!found) return sendNotFound(res);
    return res.json({
      success: true,
      status: "success",
      report: normalizeReport(found.report),
      collection: found.source.name,
    });
  } catch (err) {
    console.error("[new-scripts compat] set start time error:", err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

router.patch("/set-end-time-with-id/:recordId", async (req, res) => {
  try {
    const found = await updateReportByRecordId(req.params.recordId, {
      $set: { flowEndTime: new Date() },
    });
    if (!found) return sendNotFound(res);
    return res.json({
      success: true,
      status: "success",
      report: normalizeReport(found.report),
      collection: found.source.name,
    });
  } catch (err) {
    console.error("[new-scripts compat] set end time error:", err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

router.patch("/id/:recordId/status", async (req, res) => {
  try {
    const { recordId } = req.params;
    const status = String(req.body?.report_status || req.body?.status || "").trim();
    if (!isObjectId(recordId) || !status) {
      return res
        .status(400)
        .json({ success: false, error: "recordId and report_status are required" });
    }

    const existing = await findReportByRecordId(recordId);
    if (!existing) return sendNotFound(res);

    const reportStatus = normalizeStatusForSource(existing.source.name, status);
    const found = await updateReportByRecordId(recordId, {
      $set: { report_status: reportStatus, last_checked_at: new Date() },
    });
    if (!found) return sendNotFound(res);

    return res.json({
      success: true,
      status: "success",
      report_status: reportStatus,
      report: normalizeReport(found.report),
      collection: found.source.name,
    });
  } catch (err) {
    console.error("[new-scripts compat] id status error:", err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

router.patch("/:recordId/update-assets-by-index", async (req, res) => {
  try {
    const { recordId } = req.params;
    const updates = Array.isArray(req.body?.updates) ? req.body.updates : [];
    if (!isObjectId(recordId)) {
      return res.status(400).json({ success: false, error: "Invalid recordId" });
    }

    const found = await findReportByRecordId(recordId, false);
    if (!found) return sendNotFound(res);

    for (const item of updates) {
      const index = Number(item?.index);
      if (!Number.isInteger(index) || index < 0) continue;
      const asset = found.report.asset_data?.[index];
      if (!asset) continue;
      Object.entries(item || {}).forEach(([key, value]) => {
        if (key !== "index") asset[key] = value;
      });
    }

    await found.report.save();
    return res.json({
      success: true,
      status: "success",
      report: normalizeReport(found.report),
      collection: found.source.name,
    });
  } catch (err) {
    console.error("[new-scripts compat] update assets by index error:", err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

router.patch("/:reportId/pg-count", async (req, res) => {
  try {
    const pgCount = Number(req.body?.pg_count);
    if (!Number.isFinite(pgCount)) {
      return res.status(400).json({ success: false, error: "pg_count is required" });
    }

    const found = await updateReportByAnyId(req.params.reportId, {
      $set: { pg_count: Math.trunc(pgCount) },
    });
    if (!found) return sendNotFound(res);

    return res.json({
      success: true,
      status: "success",
      report: normalizeReport(found.report),
      collection: found.source.name,
    });
  } catch (err) {
    console.error("[new-scripts compat] pg-count error:", err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

router.patch("/:reportId/update-macros", async (req, res) => {
  try {
    const macroIdsWithPages = Array.isArray(req.body?.macro_ids_with_pages)
      ? req.body.macro_ids_with_pages
      : [];
    const found = await findReportByAnyId(req.params.reportId, false);
    if (!found) return sendNotFound(res);

    const assets = Array.isArray(found.report.asset_data)
      ? found.report.asset_data
      : [];
    macroIdsWithPages.forEach((entry, index) => {
      const macroId = Array.isArray(entry) ? entry[0] : entry?.macro_id || entry?.id;
      const pageNo = Array.isArray(entry) ? entry[1] : entry?.page || entry?.pg_no;
      if (!assets[index] || macroId === undefined || macroId === null) return;
      assets[index].id = String(macroId);
      if (pageNo !== undefined && pageNo !== null) {
        assets[index].pg_no = String(pageNo);
      }
    });

    await found.report.save();
    return res.json({
      success: true,
      status: "success",
      report: normalizeReport(found.report),
      collection: found.source.name,
    });
  } catch (err) {
    console.error("[new-scripts compat] update macros error:", err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

router.patch("/:reportId/macro/:macroId/submit-state", async (req, res) => {
  try {
    const submitState = Number(req.body?.submitState ?? req.body?.submit_state);
    if (!Number.isFinite(submitState)) {
      return res.status(400).json({ success: false, error: "submitState is required" });
    }

    const found = await findReportByAnyId(req.params.reportId, false);
    if (!found) return sendNotFound(res);

    const macroId = String(req.params.macroId);
    const assets = Array.isArray(found.report.asset_data)
      ? found.report.asset_data
      : [];
    const asset = assets.find((item) => String(item?.id || "") === macroId);
    if (!asset) {
      return res.status(404).json({ success: false, error: "Macro not found" });
    }

    asset.submitState = Math.trunc(submitState);
    found.report.report_status = computeStatusFromAssets(found.report, found.source.name);
    await found.report.save();

    return res.json({
      success: true,
      status: "success",
      report: normalizeReport(found.report),
      collection: found.source.name,
    });
  } catch (err) {
    console.error("[new-scripts compat] macro submit-state error:", err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

router.patch("/:reportId/update-multiple-macros", async (req, res) => {
  try {
    const macroUpdates = Array.isArray(req.body?.macro_updates)
      ? req.body.macro_updates
      : [];
    const found = await findReportByAnyId(req.params.reportId, false);
    if (!found) return sendNotFound(res);

    const assets = Array.isArray(found.report.asset_data)
      ? found.report.asset_data
      : [];
    macroUpdates.forEach((item) => {
      const macroId = String(item?.macro_id || item?.id || "").trim();
      if (!macroId) return;
      const asset = assets.find((entry) => String(entry?.id || "") === macroId);
      if (!asset) return;
      if (item.submitState !== undefined || item.submit_state !== undefined) {
        asset.submitState = Number(item.submitState ?? item.submit_state);
      }
      if (item.pg_no !== undefined || item.page !== undefined) {
        asset.pg_no = String(item.pg_no ?? item.page);
      }
    });

    found.report.report_status = computeStatusFromAssets(found.report, found.source.name);
    await found.report.save();

    return res.json({
      success: true,
      status: "success",
      report: normalizeReport(found.report),
      collection: found.source.name,
    });
  } catch (err) {
    console.error("[new-scripts compat] update multiple macros error:", err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

router.patch("/:recordId/set-report-id", async (req, res) => {
  try {
    const { recordId } = req.params;
    const reportId = String(req.body?.report_id || req.body?.reportId || "").trim();
    if (!isObjectId(recordId) || !reportId) {
      return res
        .status(400)
        .json({ success: false, error: "recordId and report_id are required" });
    }

    const found = await updateReportByRecordId(
      recordId,
      { $set: { report_id: reportId } },
    );

    if (!found) return sendNotFound(res);

    return res.json({
      success: true,
      status: "success",
      report: normalizeReport(found.report),
      collection: found.source.name,
    });
  } catch (err) {
    console.error("[new-scripts compat] set-report-id error:", err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

router.patch("/:reportId/status", async (req, res) => {
  try {
    const status = String(req.body?.report_status || req.body?.status || "").trim();
    if (!status) {
      return res.status(400).json({ success: false, error: "report_status is required" });
    }

    const existing = await findReportByAnyId(req.params.reportId);
    if (!existing) return sendNotFound(res);

    const reportStatus = normalizeStatusForSource(existing.source.name, status);
    const found = await updateReportByAnyId(req.params.reportId, {
      $set: { report_status: reportStatus, last_checked_at: new Date() },
    });
    if (!found) return sendNotFound(res);

    return res.json({
      success: true,
      status: "success",
      report_status: reportStatus,
      report: normalizeReport(found.report),
      collection: found.source.name,
    });
  } catch (err) {
    console.error("[new-scripts compat] status error:", err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

router.patch("/:reportId/recompute-status", async (req, res) => {
  try {
    const existing = await findReportByAnyId(req.params.reportId, false);
    if (!existing) return sendNotFound(res);

    const reportStatus = computeStatusFromAssets(existing.report, existing.source.name);
    existing.report.report_status = reportStatus;
    existing.report.last_checked_at = new Date();
    await existing.report.save();

    return res.json({
      success: true,
      status: "success",
      report_status: reportStatus,
      report: normalizeReport(existing.report),
      collection: existing.source.name,
    });
  } catch (err) {
    console.error("[new-scripts compat] recompute status error:", err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

router.patch("/update-check-status", async (req, res) => {
  try {
    const reportId = String(req.body?.report_id || req.body?.reportId || "").trim();
    if (!reportId) {
      return res.status(400).json({ success: false, error: "report_id is required" });
    }

    const set = { last_checked_at: new Date(), checked: true };
    const updates = req.body?.updates && typeof req.body.updates === "object"
      ? req.body.updates
      : {};
    Object.assign(set, updates);

    const found = await updateReportByAnyId(reportId, { $set: set });
    if (!found) return sendNotFound(res);

    return res.json({
      success: true,
      status: "success",
      report: normalizeReport(found.report),
      collection: found.source.name,
    });
  } catch (err) {
    console.error("[new-scripts compat] update check status error:", err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

router.patch("/set-start-time-by-batch-id/:batchId", async (req, res) => {
  return res.json({
    success: true,
    status: "success",
    batchId: req.params.batchId,
  });
});

router.patch("/update-elrajhi-status/:recordId", async (req, res) => {
  try {
    const { recordId } = req.params;
    if (!isObjectId(recordId)) {
      return res.status(400).json({ success: false, error: "Invalid recordId" });
    }

    const update = {};
    if (req.body?.submit_state !== undefined) {
      const submitState = Number(req.body.submit_state);
      if (Number.isFinite(submitState)) update.submit_state = submitState;
    }
    if (req.body?.report_status !== undefined) {
      update.report_status = String(req.body.report_status || "").toUpperCase();
    }
    if (Object.prototype.hasOwnProperty.call(req.body || {}, "report_id")) {
      const reportId = String(req.body.report_id || "").trim();
      update.report_id = reportId || null;
    }
    update.last_checked_at = new Date();

    const existing = await findReportByRecordId(recordId);
    if (!existing) return sendNotFound(res);
    if (update.report_status !== undefined) {
      update.report_status = normalizeStatusForSource(
        existing.source.name,
        update.report_status,
      );
    }

    const found = await updateReportByRecordId(recordId, { $set: update });
    if (!found) return sendNotFound(res);

    return res.json({
      success: true,
      status: "success",
      report: normalizeReport(found.report),
      collection: found.source.name,
    });
  } catch (err) {
    console.error("[new-scripts compat] update status error:", err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

module.exports = router;
