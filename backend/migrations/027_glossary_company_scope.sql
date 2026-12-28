ALTER TABLE glossary
    ADD COLUMN company_id UUID,
    ADD CONSTRAINT fk_glossary_company FOREIGN KEY (organization_id, company_id)
        REFERENCES company (organization_id, company_id),
    DROP CONSTRAINT uq_glossary_org_name,
    ADD CONSTRAINT uq_glossary_scope_name UNIQUE NULLS NOT DISTINCT
        (organization_id, company_id, glossary_name);
