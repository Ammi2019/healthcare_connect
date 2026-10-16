// File uploads (credentials, equipment photos). Files are stored privately under UPLOAD_DIR
// with random names, never served as static files, and checked by content as well as type.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const { config } = require('../config');
const { badRequest } = require('../lib/errors');

const TYPES = { 'application/pdf': '.pdf', 'image/jpeg': '.jpg', 'image/png': '.png' };

function uploader(folder, { required = true } = {}) {
    const dir = path.join(config.uploadDir, folder);
    fs.mkdirSync(dir, { recursive: true });
    const handler = multer({
        storage: multer.diskStorage({
            destination: (req, file, cb) => cb(null, dir),
            filename: (req, file, cb) => cb(null, crypto.randomUUID() + TYPES[file.mimetype])
        }),
        limits: { fileSize: config.maxUploadBytes, files: 1, fields: 20 },
        fileFilter: (req, file, cb) => (TYPES[file.mimetype] ? cb(null, true) : cb(badRequest('Upload a PDF, JPEG or PNG file.')))
    }).single('file');

    return (req, res, next) => handler(req, res, err => {
        if (err) return next(err);
        if (!req.file) return required ? next(badRequest('Choose a file to upload.')) : next();
        if (!signatureMatches(req.file.path, req.file.mimetype)) {
            removeFile(path.join(folder, req.file.filename));
            return next(badRequest('The file content does not match its type.'));
        }
        req.file.relativePath = path.join(folder, req.file.filename);
        next();
    });
}

// The first bytes of the file must match what the browser said it was.
function signatureMatches(file, mime) {
    const fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(8);
    fs.readSync(fd, buf, 0, 8, 0);
    fs.closeSync(fd);
    if (mime === 'application/pdf') return buf.subarray(0, 4).toString() === '%PDF';
    if (mime === 'image/png') return buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    if (mime === 'image/jpeg') return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
    return false;
}

const absolute = rel => {
    const full = path.resolve(config.uploadDir, rel);
    if (!full.startsWith(config.uploadDir + path.sep)) throw badRequest('Invalid file path.');
    return full;
};
const removeFile = rel => { try { fs.unlinkSync(absolute(rel)); } catch (e) { /* already gone */ } };

module.exports = { uploader, signatureMatches, absolute, removeFile };
