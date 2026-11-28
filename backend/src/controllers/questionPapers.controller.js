const crypto = require("crypto");
const { getUploadUrl, getPdfUrl, deleteFile, getFileStream } = require("../services/r2.service");
const { streamEncryptedPdf } = require("../utils/pdfCrypto");
const { decryptId, escapeRegex, serializeWithEncryptedId } = require("../utils/urlSecurity");
const questionPapersModel = require("../models/questionPapers.model");
const cacheService = require("../services/cacheService");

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
    const key = `question-papers/${crypto.randomUUID()}-${safeFileName}`;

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

async function createQuestionPaper(req, res) {
  try {
    const { title, subject, subjectCode, description, branch, year, semester, pdfKey, examType } = req.body;

    const questionPaper = await questionPapersModel.create({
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

    // Flush cache on new question paper creation
    await cacheService.flush();

    return res.status(201).json({
      message: "Question paper created successfully",
      questionPaper: serializeWithEncryptedId(questionPaper),
    });
  } catch (error) {
    console.log(error);
    return res.status(500).json({
      message: "Failed to create question paper",
    });
  }
}

async function viewQuestionPapers(req, res) {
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
    const total = await questionPapersModel.countDocuments(filter);
    const questionPapers = await questionPapersModel
      .find(filter)
      .select("title subject subjectCode description branch year semester examType")
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(currentLimit)
      .lean();

    return res.status(200).json({
      message: "Question papers fetched successfully",
      questionPapers: questionPapers.map(serializeWithEncryptedId),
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
      message: "Failed to fetch question papers",
    });
  }
}

async function viewPdf(req, res) {
  try {
    const resolvedId = decryptId(req.params.id);
    if (!resolvedId) {
      return res.status(400).json({ message: "Invalid document reference" });
    }
    const questionPaper = await questionPapersModel.findById(resolvedId);

    if (!questionPaper) {
      return res.status(404).json({
        message: "Question paper not found",
      });
    }

    // Encrypted binary stream mode (prevents direct PDF download & bypasses R2 CORS)
    if (req.query.stream === 'true') {
      const s3Response = await getFileStream(questionPaper.pdfKey);
      return await streamEncryptedPdf(res, s3Response);
    }

    // Only expose direct R2 URL to admins (for Dashboard admin download)
    const responsePayload = { questionPaper: serializeWithEncryptedId(questionPaper) };
    if (req.user?.role === 'admin') {
      responsePayload.pdfUrl = await getPdfUrl(questionPaper.pdfKey);
    }

    return res.status(200).json(responsePayload);
  } catch (error) {
    console.log("View PDF Error:", error);
    return res.status(500).json({
      message: "Failed to generate PDF URL",
    });
  }
}

async function updateQuestionPaper(req, res) {
  try {
    const resolvedId = decryptId(req.params.id);
    if (!resolvedId) {
      return res.status(400).json({ message: "Invalid document reference" });
    }
    const { title, subject, subjectCode, description, branch, year, semester, examType } = req.body;

    const paper = await questionPapersModel.findById(resolvedId);
    if (!paper) {
      return res.status(404).json({ message: "Question paper not found" });
    }

    if (title) paper.title = title;
    if (subject) paper.subject = subject;
    if (subjectCode) paper.subjectCode = subjectCode;
    if (description !== undefined) paper.description = description;
    if (branch) paper.branch = branch;
    if (year) paper.year = year;
    if (semester) paper.semester = semester;
    if (examType) paper.examType = examType;

    await paper.save();
    await cacheService.flush();

    return res.status(200).json({
      message: "Question paper updated successfully",
      questionPaper: serializeWithEncryptedId(paper),
    });
  } catch (error) {
    console.error("Update Question Paper Error:", error);
    return res.status(500).json({ message: "Failed to update question paper" });
  }
}

async function deleteQuestionPaper(req, res) {
  try {
    const resolvedId = decryptId(req.params.id);
    if (!resolvedId) {
      return res.status(400).json({ message: "Invalid document reference" });
    }
    const questionPaper = await questionPapersModel.findById(resolvedId);

    if (!questionPaper) {
      return res.status(404).json({
        message: "Question paper not found",
      });
    }

    await deleteFile(questionPaper.pdfKey);
    await questionPapersModel.findByIdAndDelete(resolvedId);

    // Flush cache on deletion
    await cacheService.flush();

    return res.status(200).json({
      message: "Question paper deleted successfully",
    });
  } catch (error) {
    console.log("Delete Question Paper Error:", error);
    return res.status(500).json({
      message: "Failed to delete question paper",
    });
  }
}

async function bulkDeleteQuestionPapers(req, res) {
  try {
    const { ids } = req.body;
    if (!Array.isArray(ids) || ids.length === 0) {
      return res.status(400).json({ message: "Invalid or empty IDs array" });
    }

    const resolvedIds = ids.map(decryptId).filter(Boolean);
    if (resolvedIds.length === 0) {
      return res.status(400).json({ message: "Invalid document references" });
    }

    const papers = await questionPapersModel.find({ _id: { $in: resolvedIds } });
    for (const paper of papers) {
      if (paper.pdfKey) {
        try {
          await deleteFile(paper.pdfKey);
        } catch (err) {
          console.warn(`Failed to delete R2 file for paper ${paper._id}:`, err);
        }
      }
    }

    await questionPapersModel.deleteMany({ _id: { $in: resolvedIds } });
    await cacheService.flush();

    return res.status(200).json({
      message: `${papers.length} question paper(s) deleted successfully`,
      deletedCount: papers.length,
    });
  } catch (error) {
    console.error("Bulk Delete Question Papers Error:", error);
    return res.status(500).json({ message: "Failed to bulk delete question papers" });
  }
}

module.exports = { 
  createUploadUrl, 
  createQuestionPaper, 
  viewQuestionPapers, 
  viewPdf, 
  updateQuestionPaper, 
  deleteQuestionPaper, 
  bulkDeleteQuestionPapers 
};