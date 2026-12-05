--liquibase formatted sql

--changeset aquerr:add-mission-create-update-date

ALTER TABLE mission
    ADD COLUMN created_date TIMESTAMP WITH TIME ZONE;
ALTER TABLE mission
    ADD COLUMN updated_date TIMESTAMP WITH TIME ZONE;