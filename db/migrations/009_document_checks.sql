-- 009 Checks on health workers' documents.
--
-- Two kinds of check are kept for each uploaded document, as a permanent history:
--  * scan    - the system reads the document (text from a PDF, or OCR of a photo or scan,
--              plus any QR code) and compares what it read with the worker's profile:
--              name, registration/licence number, expiry date and council.
--  * council - confirmation with the council (HPCZ or NMCZ) that the registration is valid:
--              automatically through the council's register when a connection is configured,
--              or recorded by a verifier/admin who checked the council's portal, phoned or wrote.
--
-- A scan only HELPS the reviewer: it never approves anything by itself. A practising licence
-- is approved by a verifier or administrator, who records the basis of the approval:
--  * 'council'  - a council check for this document says the registration is valid, or
--  * 'document' - the reviewer examined the document itself.

CREATE TABLE credential_checks (
    id            bigserial PRIMARY KEY,
    credential_id uuid NOT NULL REFERENCES credentials(id) ON DELETE CASCADE,
    kind          varchar(10) NOT NULL CHECK (kind IN ('scan', 'council')),
    -- scan:    match | mismatch | unreadable | error
    -- council: valid | not_found | expired | suspended | not_connected | error
    outcome       varchar(20) NOT NULL CHECK (outcome IN
                    ('match', 'mismatch', 'unreadable', 'valid', 'not_found', 'expired', 'suspended', 'not_connected', 'error')),
    -- scan: pdf_text | ocr.   council: registry (automatic) | portal | phone | email | letter | in_person
    method        varchar(20) NOT NULL CHECK (method IN ('pdf_text', 'ocr', 'registry', 'portal', 'phone', 'email', 'letter', 'in_person')),
    details       jsonb NOT NULL DEFAULT '{}',
    reference     varchar(200),                    -- e.g. the council's reply reference, or who confirmed
    checked_by    uuid REFERENCES users(id) ON DELETE SET NULL,   -- NULL = done automatically
    created_at    timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT credential_checks_kind_outcome CHECK (
        (kind = 'scan'    AND outcome IN ('match', 'mismatch', 'unreadable', 'error') AND method IN ('pdf_text', 'ocr')) OR
        (kind = 'council' AND outcome IN ('valid', 'not_found', 'expired', 'suspended', 'not_connected', 'error')
                          AND method IN ('registry', 'portal', 'phone', 'email', 'letter', 'in_person'))),
    -- a check recorded by a person must say who; an automatic one must not pretend to be a person
    CONSTRAINT credential_checks_manual_by CHECK (method IN ('pdf_text', 'ocr', 'registry') OR checked_by IS NOT NULL)
);
CREATE INDEX credential_checks_by_credential ON credential_checks (credential_id, kind, created_at DESC);

-- History is never rewritten (rows go only if the whole document record is removed)
CREATE TRIGGER credential_checks_no_update BEFORE UPDATE ON credential_checks
    FOR EACH ROW EXECUTE FUNCTION audit_log_is_append_only();

-- How an approved document was confirmed
ALTER TABLE credentials ADD COLUMN approval_basis varchar(10) CHECK (approval_basis IN ('council', 'document'));

CREATE OR REPLACE FUNCTION credentials_approval_basis() RETURNS trigger AS $$
BEGIN
    IF NEW.status = 'approved' AND OLD.status IS DISTINCT FROM 'approved' AND NEW.type = 'practising_licence' THEN
        IF NEW.approval_basis IS NULL THEN
            RAISE EXCEPTION 'Say how the practising licence was confirmed: with the council, or by examining the document'
                USING ERRCODE = 'check_violation';
        END IF;
        IF NEW.approval_basis = 'council' AND NOT EXISTS (
            SELECT 1 FROM credential_checks WHERE credential_id = NEW.id AND kind = 'council' AND outcome = 'valid') THEN
            RAISE EXCEPTION 'No council check says this licence is valid. Record the council check first'
                USING ERRCODE = 'check_violation';
        END IF;
    END IF;
    IF NEW.status <> 'approved' THEN NEW.approval_basis := NULL; END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER credentials_approval_basis_check BEFORE UPDATE OF status, approval_basis ON credentials
    FOR EACH ROW EXECUTE FUNCTION credentials_approval_basis();
