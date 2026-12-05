ALTER TABLE employees ADD COLUMN IF NOT EXISTS gender text;
--> statement-breakpoint
COMMENT ON COLUMN employees.gender IS 'Jenis kelamin (L = Laki-laki, P = Perempuan)';
--> statement-breakpoint
ALTER TABLE employees ADD COLUMN IF NOT EXISTS date_of_birth date;
--> statement-breakpoint
COMMENT ON COLUMN employees.date_of_birth IS 'Tanggal lahir';
--> statement-breakpoint
ALTER TABLE employees ADD COLUMN IF NOT EXISTS place_of_birth text;
--> statement-breakpoint
COMMENT ON COLUMN employees.place_of_birth IS 'Tempat lahir';
--> statement-breakpoint
ALTER TABLE employees ADD COLUMN IF NOT EXISTS hometown text;
--> statement-breakpoint
COMMENT ON COLUMN employees.hometown IS 'Asal daerah / kota asal';
--> statement-breakpoint
ALTER TABLE employees ADD COLUMN IF NOT EXISTS religion text;
--> statement-breakpoint
COMMENT ON COLUMN employees.religion IS 'Agama';
--> statement-breakpoint
ALTER TABLE employees ADD COLUMN IF NOT EXISTS last_education text;
--> statement-breakpoint
COMMENT ON COLUMN employees.last_education IS 'Pendidikan terakhir (e.g. S1, SMA)';
--> statement-breakpoint
ALTER TABLE employees ADD COLUMN IF NOT EXISTS id_card_address text;
--> statement-breakpoint
COMMENT ON COLUMN employees.id_card_address IS 'Alamat sesuai KTP';
--> statement-breakpoint
ALTER TABLE employees ADD COLUMN IF NOT EXISTS residential_address text;
--> statement-breakpoint
COMMENT ON COLUMN employees.residential_address IS 'Alamat domisili';
--> statement-breakpoint
ALTER TABLE employees ADD COLUMN IF NOT EXISTS bank_account_holder_name text;
--> statement-breakpoint
COMMENT ON COLUMN employees.bank_account_holder_name IS 'Nama pemilik rekening bank';
--> statement-breakpoint
ALTER TABLE employees ADD COLUMN IF NOT EXISTS salary_basis text;
--> statement-breakpoint
COMMENT ON COLUMN employees.salary_basis IS 'Dasar gaji: gross atau net';
--> statement-breakpoint
ALTER TABLE employees ADD COLUMN IF NOT EXISTS bpjs_kesehatan_no text;
--> statement-breakpoint
COMMENT ON COLUMN employees.bpjs_kesehatan_no IS 'No. BPJS Kesehatan (opsional)';
--> statement-breakpoint
ALTER TABLE employees ADD COLUMN IF NOT EXISTS bpjs_ketenagakerjaan_no text;
--> statement-breakpoint
COMMENT ON COLUMN employees.bpjs_ketenagakerjaan_no IS 'No. BPJS Ketenagakerjaan / TK (opsional)';
--> statement-breakpoint
ALTER TABLE employees ADD COLUMN IF NOT EXISTS emergency_contact_name text;
--> statement-breakpoint
COMMENT ON COLUMN employees.emergency_contact_name IS 'Nama kontak darurat';
--> statement-breakpoint
ALTER TABLE employees ADD COLUMN IF NOT EXISTS emergency_contact_number text;
--> statement-breakpoint
COMMENT ON COLUMN employees.emergency_contact_number IS 'No. telepon kontak darurat';
--> statement-breakpoint
ALTER TABLE employees ADD COLUMN IF NOT EXISTS emergency_contact_relation text;
--> statement-breakpoint
COMMENT ON COLUMN employees.emergency_contact_relation IS 'Hubungan kontak darurat (mis. istri, orang tua)';
