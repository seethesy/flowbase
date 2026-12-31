-- Technical no longer reads or edits pay. An Admin can give the area back in
-- Roles & Access.
UPDATE "role_permissions" SET "level" = 'none', "updated_at" = now()
WHERE "role" = 'technical' AND "area" = 'staff_pay' AND "level" <> 'none';
