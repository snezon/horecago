-- AlterTable
ALTER TABLE "User" ADD COLUMN "emailVerifiedAt" DATETIME;

-- До этой миграции пользователя можно было создать единственным способом —
-- перейдя по ссылке из письма, так что владение адресом все существующие уже
-- доказали. Иначе они разом перестали бы видеть контакты своих кандидатов.
UPDATE "User" SET "emailVerifiedAt" = "createdAt" WHERE "emailVerifiedAt" IS NULL;
