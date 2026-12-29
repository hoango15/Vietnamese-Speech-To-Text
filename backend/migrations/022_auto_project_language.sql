ALTER DOMAIN dom_lang_code DROP CONSTRAINT dom_lang_code_check;
ALTER DOMAIN dom_lang_code ADD CONSTRAINT dom_lang_code_check
    CHECK (VALUE = 'auto' OR VALUE ~ '^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$');
