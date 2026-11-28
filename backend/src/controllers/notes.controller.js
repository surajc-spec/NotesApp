const crypto = require("crypto");
const { getUploadUrl, getPdfUrl, deleteFile, getFileStream } = require("../services/r2.service");
const { streamEncryptedPdf } = require("../utils/pdfCrypto");
const { decryptId, escapeRegex, serializeWithEncryptedId } = require("../utils/urlSecurity");
const notesModel = require('../models/notes.model');
const cacheService = require('../services/cacheService');
const aiService = require('../services/ai.service');

async function createUploadUrl(req, res) {
  try {
    const { fileName, fileType, fileSize } = req.body;
    if (!fileName || !fileType || !fileSize) {
      return res.status(400).json({
        message: "File name, file type and file size are required",
      });
    }

    if (fileType !== "application/pdf") {
      return res.status(400).json({
        message: "Only PDF files are allowed",
      });
    }
    const MAX_FILE_SIZE = 15 * 1024 * 1024;

    if (fileSize > MAX_FILE_SIZE) {
      return res.status(400).json({
        message: "PDF size cannot exceed 15 MB",
      });
    }

    const safeFileName = fileName.replace(/[\/\\]/g, "_");
    const key = `notes/${crypto.randomUUID()}-${safeFileName}`;

    const uploadUrl = await getUploadUrl(key);

    return res.status(200).json({
      uploadUrl,
      key,
    });
  } catch (error) {
    console.log(error);
    return res.status(500).json({
      message: "Failed to generate upload URL",
    });
  }
}

async function createNote(req, res) {
  try {
    const { title, subject, subjectCode, description, branch, year, semester, pdfKey, examType } = req.body;
    const notes = await notesModel.create({
      title,
      subject,
      subjectCode,
      description,
      branch,
      year,
      semester,
      pdfKey,
      examType,
    });

    // Flush cache on new note creation
    await cacheService.flush();

    return res.status(201).json({
      message: "Note created successfully",
      notes: serializeWithEncryptedId(notes),
    });
  } catch (error) {
    console.log(error);
    return res.status(500).json({
      message: "Failed to create note",
    });
  }
}

async function viewNotes(req, res) {
  try {
    const { branch, year, semester, subjectCode, examType, page = 1, limit = 50 } = req.query;
    const filter = {};

    if (branch && branch !== 'all') {
      filter.branch = new RegExp(`^${escapeRegex(branch)}$`, 'i');
    }
    if (semester && semester !== 'all') {
      const semNum = Number(semester);
      if (Number.isFinite(semNum)) filter.semester = semNum;
    }
    if (year && year !== 'all' && (!semester || semester === 'all')) {
      filter.year = new RegExp(escapeRegex(year), 'i');
    }
    if (subjectCode) {
      filter.subjectCode = new RegExp(escapeRegex(subjectCode), 'i');
    }
    if (examType && examType !== 'all') {
      const cleanExam = String(examType).trim().toLowerCase().replace(/[-_ ]/g, '');
      if (cleanExam === 'insem') {
        filter.examType = { $regex: /^in[-_\s]?sem$/i };
      } else if (cleanExam === 'endsem') {
        filter.examType = { $regex: /^end[-_\s]?sem$/i };
      } else {
        filter.examType = new RegExp(`^${escapeRegex(examType)}$`, 'i');
      }
    }

    const currentPage = Math.max(Number(page) || 1, 1);
    const currentLimit = Math.min(Math.max(Number(limit) || 50, 1), 200);

    const skip = (currentPage - 1) * currentLimit;
    const total = await notesModel.countDocuments(filter);
    const notes = await notesModel
      .find(filter)
      .select("title subject subjectCode description branch year semester examType")
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(currentLimit)
      .lean();

    return res.status(200).json({
      message: "Notes fetched successfully",
      notes: notes.map(serializeWithEncryptedId),
      pagination: {
        page: Number(page),
        limit: Number(currentLimit),
        total,
        totalPages: Math.ceil(total / currentLimit),
      },
    });
  } catch (error) {
    console.log(error);
    return res.status(500).json({
      message: "Failed to fetch notes",
    });
  }
}

async function viewPdf(req, res) {
  try {
    const resolvedId = decryptId(req.params.id);
    if (!resolvedId) {
      return res.status(400).json({ message: "Invalid document reference" });
    }
    const note = await notesModel.findById(resolvedId);

    if (!note) {
      return res.status(404).json({
        message: "Note not found",
      });
    }

    // Encrypted binary stream mode (prevents direct PDF download & bypasses R2 CORS)
    if (req.query.stream === 'true') {
      const s3Response = await getFileStream(note.pdfKey);
      return await streamEncryptedPdf(res, s3Response);
    }

    // Only expose direct R2 URL to admins (for Dashboard admin download)
    const responsePayload = { note: serializeWithEncryptedId(note) };
    if (req.user?.role === 'admin') {
      responsePayload.pdfUrl = await getPdfUrl(note.pdfKey);
    }

    return res.status(200).json(responsePayload);
  } catch (error) {
    console.log(error);
    return res.status(500).json({
      message: "Failed to generate PDF URL",
    });
  }
}

async function updateNote(req, res) {
  try {
    const resolvedId = decryptId(req.params.id);
    if (!resolvedId) {
      return res.status(400).json({ message: "Invalid document reference" });
    }
    const { title, subject, subjectCode, description, branch, year, semester, examType } = req.body;

    const note = await notesModel.findById(resolvedId);
    if (!note) {
      return res.status(404).json({ message: "Note not found" });
    }

    if (title) note.title = title;
    if (subject) note.subject = subject;
    if (subjectCode) note.subjectCode = subjectCode;
    if (description !== undefined) note.description = description;
    if (branch) note.branch = branch;
    if (year) note.year = year;
    if (semester) note.semester = semester;
    if (examType) note.examType = examType;

    await note.save();
    await cacheService.flush();

    return res.status(200).json({
      message: "Note updated successfully",
      note: serializeWithEncryptedId(note),
    });
  } catch (error) {
    console.error("Update Note Error:", error);
    return res.status(500).json({ message: "Failed to update note" });
  }
}

async function deleteNotes(req, res) {
  try {
    const resolvedId = decryptId(req.params.id);
    if (!resolvedId) {
      return res.status(400).json({ message: "Invalid document reference" });
    }
    const note = await notesModel.findById(resolvedId);

    if (!note) {
      return res.status(404).json({
        message: "Note not found",
      });
    }

    await deleteFile(note.pdfKey);
    await notesModel.findByIdAndDelete(resolvedId);

    // Flush cache on note deletion
    await cacheService.flush();

    return res.status(200).json({
      message: "Note deleted successfully",
    });
  } catch (error) {
    console.log(error);
    return res.status(500).json({
      message: "Failed to delete note",
    });
  }
}

async function bulkDeleteNotes(req, res) {
  try {
    const { ids } = req.body;
    if (!Array.isArray(ids) || ids.length === 0) {
      return res.status(400).json({ message: "Invalid or empty IDs array" });
    }

    const resolvedIds = ids.map(decryptId).filter(Boolean);
    if (resolvedIds.length === 0) {
      return res.status(400).json({ message: "Invalid document references" });
    }

    const notes = await notesModel.find({ _id: { $in: resolvedIds } });
    for (const note of notes) {
      if (note.pdfKey) {
        try {
          await deleteFile(note.pdfKey);
        } catch (err) {
          console.warn(`Failed to delete R2 file for note ${note._id}:`, err);
        }
      }
    }

    await notesModel.deleteMany({ _id: { $in: resolvedIds } });
    await cacheService.flush();

    return res.status(200).json({
      message: `${notes.length} note(s) deleted successfully`,
      deletedCount: notes.length,
    });
  } catch (error) {
    console.error("Bulk Delete Notes Error:", error);
    return res.status(500).json({ message: "Failed to bulk delete notes" });
  }
}

async function getNoteSummary(req, res) {
  try {
    const id = decryptId(req.params.id);
    if (!id) {
      return res.status(400).json({ message: "Invalid document reference" });
    }
    const note = await notesModel.findById(id);

    if (!note) {
      return res.status(404).json({ message: "Note not found" });
    }

    // 1. If summary is already cached and ready, return instantly (<50ms)
    if (note.summary && note.summary.status === 'ready' && note.summary.content) {
      return res.status(200).json({
        summary: note.summary.content,
        generatedAt: note.summary.generatedAt,
        isCached: true,
      });
    }

    // 2. If currently generating by another concurrent request, wait briefly
    if (note.summary && note.summary.status === 'generating') {
      for (let i = 0; i < 8; i++) {
        await new Promise((r) => setTimeout(r, 1500));
        const updated = await notesModel.findById(id).select('summary');
        if (updated?.summary?.status === 'ready' && updated.summary.content) {
          return res.status(200).json({
            summary: updated.summary.content,
            generatedAt: updated.summary.generatedAt,
            isCached: true,
          });
        }
      }
    }

    // 3. Mark as generating
    note.summary = {
      content: null,
      status: 'generating',
      generatedAt: new Date(),
    };
    await note.save();

    // 4. Generate summary using Gemini
    try {
      const summaryMarkdown = await aiService.generatePdfSummary(note.pdfKey, {
        title: note.title,
        subject: note.subject,
        branch: note.branch,
        semester: note.semester,
      });

      note.summary = {
        content: summaryMarkdown,
        status: 'ready',
        generatedAt: new Date(),
      };
      await note.save();

      return res.status(200).json({
        summary: summaryMarkdown,
        generatedAt: note.summary.generatedAt,
        isCached: false,
      });
    } catch (genError) {
      console.error(`AI generation failed for note ${id}:`, genError);
      note.summary.status = 'failed';
      await note.save();
      return res.status(500).json({
        message: "Failed to generate AI summary. Please try again in a few moments.",
        error: genError.message,
      });
    }
  } catch (error) {
    console.error("Error in getNoteSummary:", error);
    return res.status(500).json({ message: "Failed to retrieve note summary" });
  }
}

async function regenerateNoteSummary(req, res) {
  try {
    const id = decryptId(req.params.id);
    if (!id) {
      return res.status(400).json({ message: "Invalid document reference" });
    }
    const note = await notesModel.findById(id);

    if (!note) {
      return res.status(404).json({ message: "Note not found" });
    }

    note.summary = {
      content: null,
      status: 'generating',
      generatedAt: new Date(),
    };
    await note.save();

    const summaryMarkdown = await aiService.generatePdfSummary(note.pdfKey, {
      title: note.title,
      subject: note.subject,
      branch: note.branch,
      semester: note.semester,
    });

    note.summary = {
      content: summaryMarkdown,
      status: 'ready',
      generatedAt: new Date(),
    };
    await note.save();

    return res.status(200).json({
      summary: summaryMarkdown,
      generatedAt: note.summary.generatedAt,
      isCached: false,
    });
  } catch (error) {
    console.error("Error regenerating note summary:", error);
    return res.status(500).json({ message: "Failed to regenerate summary" });
  }
}

module.exports = {
  createUploadUrl,
  createNote,
  viewNotes,
  viewPdf,
  updateNote,
  deleteNotes,
  bulkDeleteNotes,
  getNoteSummary,
  regenerateNoteSummary,
};