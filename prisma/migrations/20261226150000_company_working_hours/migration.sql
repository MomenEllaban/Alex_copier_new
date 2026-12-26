-- ساعات العمل على مستوى الشركة + مفتاح تتبع الحضور.
--
-- The grace period existed but there was nowhere to say when the day starts, so
-- every fingerprint read «في الموعد». The working day is one company setting,
-- and attendance stays informational until the switch is on: while it is off no
-- lateness or absence reduces a payroll sheet automatically.

ALTER TABLE "HrSetting" ADD COLUMN "workStartTime" TEXT NOT NULL DEFAULT '09:00';
ALTER TABLE "HrSetting" ADD COLUMN "workEndTime" TEXT NOT NULL DEFAULT '17:00';
ALTER TABLE "HrSetting" ADD COLUMN "attendanceTrackingEnabled" BOOLEAN NOT NULL DEFAULT false;
