import express from 'express';
import { createServer as createViteServer } from 'vite';
import path from 'path';
import { fileURLToPath } from 'url';
import Database from 'better-sqlite3';
import session from 'express-session';
import bcrypt from 'bcryptjs';
import multer from 'multer';
import nodemailer from 'nodemailer';
import dotenv from 'dotenv';

dotenv.config();

declare module 'express-session' {
  interface SessionData {
    userId: number;
    role: string;
  }
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const db = new Database('jobportal.db');

// Initialize Database
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT UNIQUE NOT NULL,
    password TEXT NOT NULL,
    role TEXT CHECK(role IN ('STUDENT', 'EMPLOYER', 'ADMIN')) NOT NULL,
    skills TEXT,
    experience TEXT,
    resume BLOB,
    resume_name TEXT,
    resume_mimetype TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS jobs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    employer_id INTEGER NOT NULL,
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    required_skills TEXT NOT NULL,
    salary TEXT NOT NULL,
    location TEXT NOT NULL,
    experience_required TEXT NOT NULL,
    status TEXT CHECK(status IN ('PENDING', 'APPROVED', 'REJECTED')) DEFAULT 'PENDING',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (employer_id) REFERENCES users(id)
  );

  CREATE TABLE IF NOT EXISTS applications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    job_id INTEGER NOT NULL,
    student_id INTEGER NOT NULL,
    status TEXT CHECK(status IN ('APPLIED', 'SHORTLISTED', 'REJECTED')) DEFAULT 'APPLIED',
    applied_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(job_id, student_id),
    FOREIGN KEY (job_id) REFERENCES jobs(id),
    FOREIGN KEY (student_id) REFERENCES users(id)
  );
`);

// Seed Admin if not exists
const adminEmail = 'admin@jobflow.com';
const adminExists = db.prepare('SELECT id FROM users WHERE email = ?').get(adminEmail);
if (!adminExists) {
  const hashedPassword = bcrypt.hashSync('admin123', 10);
  db.prepare('INSERT INTO users (name, email, password, role) VALUES (?, ?, ?, ?)').run('System Admin', adminEmail, hashedPassword, 'ADMIN');
}

// Seed Mock Employer and Jobs if none exist
const employerEmail = 'employer@jobflow.com';
let employer: any = db.prepare('SELECT id FROM users WHERE email = ?').get(employerEmail);
if (!employer) {
  const hashedPassword = bcrypt.hashSync('employer123', 10);
  const result = db.prepare('INSERT INTO users (name, email, password, role) VALUES (?, ?, ?, ?)').run('TechCorp Solutions', employerEmail, hashedPassword, 'EMPLOYER');
  employer = { id: result.lastInsertRowid };
}

const jobsCount = db.prepare('SELECT COUNT(*) as count FROM jobs').get() as any;
if (jobsCount.count === 0) {
  const seedJobs = [
    {
      title: 'Senior Software Engineer',
      description: 'We are looking for an experienced Software Engineer to join our core platform team. You will be responsible for building scalable backend services and mentoring junior developers.',
      skills: 'Node.js, TypeScript, PostgreSQL, AWS',
      salary: '$120,000 - $160,000',
      location: 'Remote',
      experience: '5+ years'
    },
    {
      title: 'Product Manager',
      description: 'Lead the product strategy for our customer-facing applications. Work closely with engineering and design to deliver high-impact features.',
      skills: 'Product Strategy, Agile, User Research, Analytics',
      salary: '$110,000 - $140,000',
      location: 'New York, NY',
      experience: '3+ years'
    },
    {
      title: 'UI/UX Designer',
      description: 'Create beautiful and intuitive user interfaces for our mobile and web products. You will be involved in the entire design process from wireframing to high-fidelity prototypes.',
      skills: 'Figma, Adobe XD, User Testing, Visual Design',
      salary: '$90,000 - $130,000',
      location: 'San Francisco, CA',
      experience: '2+ years'
    },
    {
      title: 'Data Scientist',
      description: 'Analyze large datasets to extract meaningful insights and build predictive models that drive business decisions.',
      skills: 'Python, R, SQL, Machine Learning, Statistics',
      salary: '$130,000 - $170,000',
      location: 'Austin, TX',
      experience: '4+ years'
    },
    {
      title: 'Frontend Developer',
      description: 'Build responsive and interactive web applications using modern frontend technologies. Focus on performance and accessibility.',
      skills: 'React, Tailwind CSS, JavaScript, Vite',
      salary: '$100,000 - $140,000',
      location: 'Remote',
      experience: '3+ years'
    }
  ];

  const insertJob = db.prepare('INSERT INTO jobs (employer_id, title, description, required_skills, salary, location, experience_required, status) VALUES (?, ?, ?, ?, ?, ?, ?, \'APPROVED\')');
  seedJobs.forEach(job => {
    insertJob.run(employer.id, job.title, job.description, job.skills, job.salary, job.location, job.experience);
  });
}

const app = express();
const PORT = 4000;

app.use(express.json());
app.use(session({
  secret: 'jobflow-secret-key',
  resave: false,
  saveUninitialized: false,
  cookie: { secure: false, maxAge: 24 * 60 * 60 * 1000 } // 24 hours
}));

const storage = multer.memoryStorage();
const upload = multer({ storage });

// Email Transporter (Mock for now, but configured)
const transporter = nodemailer.createTransport({
  host: process.env.SMTP_HOST || 'smtp.ethereal.email',
  port: parseInt(process.env.SMTP_PORT || '587'),
  auth: {
    user: process.env.SMTP_USER || 'mock_user',
    pass: process.env.SMTP_PASS || 'mock_pass',
  },
});

async function sendEmail(to: string, subject: string, text: string) {
  try {
    await transporter.sendMail({ from: '"JobFlow" <noreply@jobflow.com>', to, subject, text });
  } catch (error) {
    console.error('Email failed:', error);
  }
}

// Auth Middleware
const isAuthenticated = (req: any, res: any, next: any) => {
  if (req.session.userId) return next();
  res.status(401).json({ error: 'Unauthorized' });
};

const hasRole = (roles: string[]) => (req: any, res: any, next: any) => {
  if (req.session.role && roles.includes(req.session.role)) return next();
  res.status(403).json({ error: 'Forbidden' });
};

// --- API ROUTES ---

// Auth
app.post('/api/register', (req, res) => {
  const { name, email, password, role } = req.body;
  try {
    const hashedPassword = bcrypt.hashSync(password, 10);
    const result = db.prepare('INSERT INTO users (name, email, password, role) VALUES (?, ?, ?, ?)').run(name, email, hashedPassword, role);
    res.json({ id: result.lastInsertRowid });
  } catch (error: any) {
    res.status(400).json({ error: error.message });
  }
});

app.post('/api/login', (req, res) => {
  const { email, password } = req.body;
  const user: any = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
  if (user && bcrypt.compareSync(password, user.password)) {
    req.session.userId = user.id;
    req.session.role = user.role;
    res.json({ id: user.id, name: user.name, role: user.role, email: user.email });
  } else {
    res.status(401).json({ error: 'Invalid credentials' });
  }
});

app.post('/api/logout', (req, res) => {
  req.session.destroy(() => res.json({ success: true }));
});

app.get('/api/me', (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not logged in' });
  const user: any = db.prepare('SELECT id, name, email, role, skills, experience FROM users WHERE id = ?').get(req.session.userId);
  res.json(user);
});

// Profile
app.put('/api/profile', isAuthenticated, upload.single('resume'), (req, res) => {
  const { name, skills, experience } = req.body;
  const userId = req.session.userId;
  
  if (req.file) {
    db.prepare('UPDATE users SET name = ?, skills = ?, experience = ?, resume = ?, resume_name = ?, resume_mimetype = ? WHERE id = ?')
      .run(name, skills, experience, req.file.buffer, req.file.originalname, req.file.mimetype, userId);
  } else {
    db.prepare('UPDATE users SET name = ?, skills = ?, experience = ? WHERE id = ?')
      .run(name, skills, experience, userId);
  }
  res.json({ success: true });
});

app.get('/api/resume/:userId', isAuthenticated, (req, res) => {
  const user: any = db.prepare('SELECT resume, resume_name, resume_mimetype FROM users WHERE id = ?').get(req.params.userId);
  if (!user || !user.resume) return res.status(404).send('Resume not found');
  res.setHeader('Content-Type', user.resume_mimetype);
  res.setHeader('Content-Disposition', `attachment; filename="${user.resume_name}"`);
  res.send(user.resume);
});

// Jobs
app.post('/api/jobs', isAuthenticated, hasRole(['EMPLOYER']), (req, res) => {
  const { title, description, required_skills, salary, location, experience_required } = req.body;
  const result = db.prepare('INSERT INTO jobs (employer_id, title, description, required_skills, salary, location, experience_required) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(req.session.userId, title, description, required_skills, salary, location, experience_required);
  res.json({ id: result.lastInsertRowid });
});

app.get('/api/jobs', (req, res) => {
  const { keyword, location, skills, experience, salary } = req.query;
  let query = "SELECT j.*, u.name as employer_name FROM jobs j JOIN users u ON j.employer_id = u.id WHERE j.status = 'APPROVED'";
  const params: any[] = [];

  if (keyword) {
    query += " AND (j.title LIKE ? OR j.description LIKE ?)";
    params.push(`%${keyword}%`, `%${keyword}%`);
  }
  if (location) {
    query += " AND j.location LIKE ?";
    params.push(`%${location}%`);
  }
  if (skills) {
    query += " AND j.required_skills LIKE ?";
    params.push(`%${skills}%`);
  }
  if (experience) {
    query += " AND j.experience_required LIKE ?";
    params.push(`%${experience}%`);
  }
  if (salary) {
    query += " AND j.salary LIKE ?";
    params.push(`%${salary}%`);
  }

  const jobs = db.prepare(query).all(...params);
  res.json(jobs);
});

app.get('/api/employer/jobs', isAuthenticated, hasRole(['EMPLOYER']), (req, res) => {
  const jobs = db.prepare('SELECT * FROM jobs WHERE employer_id = ?').all(req.session.userId);
  res.json(jobs);
});

app.put('/api/jobs/:id', isAuthenticated, hasRole(['EMPLOYER']), (req, res) => {
  const { title, description, required_skills, salary, location, experience_required } = req.body;
  db.prepare('UPDATE jobs SET title = ?, description = ?, required_skills = ?, salary = ?, location = ?, experience_required = ?, status = "PENDING" WHERE id = ? AND employer_id = ?')
    .run(title, description, required_skills, salary, location, experience_required, req.params.id, req.session.userId);
  res.json({ success: true });
});

app.delete('/api/jobs/:id', isAuthenticated, hasRole(['EMPLOYER']), (req, res) => {
  db.prepare('DELETE FROM jobs WHERE id = ? AND employer_id = ?').run(req.params.id, req.session.userId);
  res.json({ success: true });
});

// Admin Jobs
app.get('/api/admin/jobs', isAuthenticated, hasRole(['ADMIN']), (req, res) => {
  const jobs = db.prepare('SELECT j.*, u.name as employer_name FROM jobs j JOIN users u ON j.employer_id = u.id').all();
  res.json(jobs);
});

app.put('/api/admin/jobs/:id/status', isAuthenticated, hasRole(['ADMIN']), (req, res) => {
  const { status } = req.body;
  db.prepare('UPDATE jobs SET status = ? WHERE id = ?').run(status, req.params.id);
  res.json({ success: true });
});

// Applications
app.post('/api/applications', isAuthenticated, hasRole(['STUDENT']), async (req, res) => {
  const { job_id } = req.body;
  const student_id = req.session.userId;
  try {
    db.prepare('INSERT INTO applications (job_id, student_id) VALUES (?, ?)').run(job_id, student_id);
    
    // Notify Employer
    const job: any = db.prepare('SELECT j.title, u.email as employer_email, u.name as employer_name FROM jobs j JOIN users u ON j.employer_id = u.id WHERE j.id = ?').get(job_id);
    const student: any = db.prepare('SELECT name, email FROM users WHERE id = ?').get(student_id);
    
    await sendEmail(job.employer_email, `New Application for ${job.title}`, `Hello ${job.employer_name}, ${student.name} has applied for your job posting: ${job.title}.`);
    await sendEmail(student.email, `Application Submitted`, `You have successfully applied for ${job.title}.`);

    res.json({ success: true });
  } catch (error: any) {
    res.status(400).json({ error: 'Already applied or invalid job' });
  }
});

app.get('/api/student/applications', isAuthenticated, hasRole(['STUDENT']), (req, res) => {
  const apps = db.prepare(`
    SELECT a.*, j.title, j.location, j.salary, u.name as employer_name 
    FROM applications a 
    JOIN jobs j ON a.job_id = j.id 
    JOIN users u ON j.employer_id = u.id 
    WHERE a.student_id = ?
  `).all(req.session.userId);
  res.json(apps);
});

app.get('/api/employer/jobs/:jobId/applicants', isAuthenticated, hasRole(['EMPLOYER']), (req, res) => {
  const applicants = db.prepare(`
    SELECT a.*, u.name, u.email, u.skills, u.experience, u.id as user_id
    FROM applications a 
    JOIN users u ON a.student_id = u.id 
    JOIN jobs j ON a.job_id = j.id
    WHERE a.job_id = ? AND j.employer_id = ?
  `).all(req.params.jobId, req.session.userId);
  res.json(applicants);
});

app.put('/api/applications/:id/status', isAuthenticated, hasRole(['EMPLOYER']), async (req, res) => {
  const { status } = req.body;
  db.prepare('UPDATE applications SET status = ? WHERE id = ?').run(status, req.params.id);
  
  // Notify Student
  const app: any = db.prepare(`
    SELECT a.status, u.email, u.name, j.title 
    FROM applications a 
    JOIN users u ON a.student_id = u.id 
    JOIN jobs j ON a.job_id = j.id 
    WHERE a.id = ?
  `).get(req.params.id);
  
  await sendEmail(app.email, `Application Status Update`, `Hello ${app.name}, your application for ${app.title} has been updated to: ${status}.`);
  
  res.json({ success: true });
});

// Analytics
app.get('/api/analytics', isAuthenticated, (req, res) => {
  const totalJobs = db.prepare('SELECT COUNT(*) as count FROM jobs WHERE status = "APPROVED"').get() as any;
  const totalApps = db.prepare('SELECT COUNT(*) as count FROM applications').get() as any;
  const statusDist = db.prepare('SELECT status, COUNT(*) as count FROM applications GROUP BY status').all();
  res.json({ totalJobs: totalJobs.count, totalApps: totalApps.count, statusDist });
});

// Vite middleware setup
async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
