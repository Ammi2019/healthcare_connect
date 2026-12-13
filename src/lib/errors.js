// One error shape for the whole API: { error: "message", details?: {...} }.
// Database rule violations (triggers, checks, unique keys) become friendly 4xx answers.
const multer = require('multer');

/** An error that already knows its HTTP status. Throw one from any route. */
class HttpError extends Error {
    constructor(status, message, details) {
        super(message);
        this.status = status;
        this.details = details;
    }
}

// Shortcuts used throughout the routes:
//   400 badRequest   - the input is wrong (details lists each field)
//   401 unauthorized - not signed in, or the token is invalid/expired
//   403 forbidden    - signed in, but this role may not do it
//   404 notFound     - no such record (also used to avoid revealing that a record exists)
//   409 conflict     - valid input, but a business rule says no
const badRequest = (msg, details) => new HttpError(400, msg, details);
const unauthorized = msg => new HttpError(401, msg || 'Please sign in.');
const forbidden = msg => new HttpError(403, msg || 'You do not have permission to do this.');
const notFound = msg => new HttpError(404, msg || 'Not found.');
const conflict = (msg, details) => new HttpError(409, msg, details);

const UNIQUE_MESSAGES = {
    users_phone_key: 'That phone number is already registered.',
    users_email_key: 'That email address is already registered.',
    pledge_signatures_practitioner_id_pledge_version_id_key: 'You have already signed this pledge.',
    practitioner_equipment_practitioner_id_item_id_key: 'This equipment item is already on your list.',
    reviews_booking_id_key: 'This visit has already been rated.',
    consents_one_ongoing: 'You have already given this practitioner ongoing access.',
    consents_one_per_booking: 'Access for this visit has already been given.',
    file_access_requests_one_pending: 'You already have a request waiting for the patient.',
    diagnoses_one_primary: 'This encounter already has a primary diagnosis.',
    districts_nrc_code_key: 'Another district already uses that NRC code.'
};

// Plain CHECK constraints (not trigger messages) that a user can run into
const CHECK_MESSAGES = {
    bookings_visit_in_zambia: 'The visit location must be in Zambia.',
    bookings_checkin_in_zambia: 'You must be in Zambia to start a visit.',
    encounters_started_in_zambia: 'You must be in Zambia to start a visit.'
};

// Translate a PostgreSQL error into an HttpError, or return null if it is not a known kind.
function fromPg(err) {
    if (!err || typeof err.code !== 'string') return null;
    switch (err.code) {
        case '23505': return conflict(UNIQUE_MESSAGES[err.constraint] || 'That record already exists.');
        case '23P01': return conflict('That time was just taken by another booking. Please choose another time.');
        case '23503': return badRequest('A linked record does not exist.');
        case '23514': // check_violation, including the rule triggers in 005_rules.sql
            if (CHECK_MESSAGES[err.constraint]) return conflict(CHECK_MESSAGES[err.constraint]);
            return conflict(err.message);
        case 'P0001': // RAISE EXCEPTION without a code
            return conflict(err.message);
        case '42501': return forbidden(err.message);
        case '22P02': return badRequest('One of the values is not in the right format.');
        case '22007': case '22008': return badRequest('One of the dates is not valid.');
        // A missing table, column or function means the code is newer than the database:
        // a migration has not been applied. Say so plainly instead of "Something went wrong".
        case '42P01': case '42703': case '42883': {
            console.error(`Database out of date (${err.code}): ${err.message}. Run "npm run db:migrate" and restart the API.`);
            return new HttpError(503, 'The database is not up to date. Ask the administrator to run "npm run db:migrate" and restart the API.');
        }
        default: return null;
    }
}

/**
 * Last middleware in the app. Converts any error into the standard JSON shape.
 * Unknown errors are logged on the server and the user only sees a generic 500 message,
 * so internal details (SQL, stack traces) never leak.
 */
function errorHandler(err, req, res, next) { // eslint-disable-line no-unused-vars
    let e = err instanceof HttpError ? err : null;
    if (!e && err instanceof multer.MulterError) {
        e = badRequest(err.code === 'LIMIT_FILE_SIZE' ? 'The file is too large (10 MB maximum).' : 'The upload could not be read.');
    }
    if (!e && err.type === 'entity.parse.failed') e = badRequest('The request body is not valid JSON.');
    if (!e) e = fromPg(err);
    if (!e) {
        console.error(err);
        e = new HttpError(500, 'Something went wrong. Please try again.');
    }
    res.status(e.status).json({ error: e.message, ...(e.details ? { details: e.details } : {}) });
}

module.exports = { HttpError, badRequest, unauthorized, forbidden, notFound, conflict, fromPg, errorHandler };
