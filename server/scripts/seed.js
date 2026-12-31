const path = require('path');
// Load .env from project root or server directory
require('dotenv').config({ path: path.resolve(__dirname, '../../.env') });
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });
const mongoose = require('mongoose');
const { connectDB, disconnectDB } = require('../config/db');

const User = require('../models/User');
const Teacher = require('../models/Teacher');
const Student = require('../models/Student');
const Subject = require('../models/Subject');
const AttendanceSession = require('../models/AttendanceSession');
const AttendanceRecord = require('../models/AttendanceRecord');
const LeaveRequest = require('../models/LeaveRequest');
const AuditLog = require('../models/AuditLog');
const Campus = require('../models/Campus');
const EligibilityRule = require('../models/EligibilityRule');
const TimetableSlot = require('../models/TimetableSlot');
const AcademicEvent = require('../models/AcademicEvent');
const CounsellingNote = require('../models/CounsellingNote');
const QrAttendanceToken = require('../models/QrAttendanceToken');
const BiometricCheckin = require('../models/BiometricCheckin');
const AttendanceCorrection = require('../models/AttendanceCorrection');
const FacultySubstitution = require('../models/FacultySubstitution');
const NotificationLog = require('../models/NotificationLog');
const JobRun = require('../models/JobRun');
const CronSchedule = require('../models/CronSchedule');
const IdempotencyRecord = require('../models/IdempotencyRecord');
const FraudAlert = require('../models/FraudAlert');
const FraudSettings = require('../models/FraudSettings');
const FaceEmbedding = require('../models/FaceEmbedding');
const LivenessChallenge = require('../models/LivenessChallenge');
const Badge = require('../models/Badge');
const StudentBadge = require('../models/StudentBadge');
const StudentGoal = require('../models/StudentGoal');
const Assessment = require('../models/Assessment');
const MarkEntry = require('../models/MarkEntry');
const GradeScale = require('../models/GradeScale');
const SemesterResult = require('../models/SemesterResult');
const ArchivedRecord = require('../models/ArchivedRecord');
const MlModelVersion = require('../models/MlModelVersion');
const AiPolicySettings = require('../models/AiPolicySettings');
const Announcement = require('../models/Announcement');
const MessageThread = require('../models/MessageThread');
const PtmSlot = require('../models/PtmSlot');
const PushSubscription = require('../models/PushSubscription');
const NotificationPreference = require('../models/NotificationPreference');
const NotificationTemplate = require('../models/NotificationTemplate');
const ReportTemplate = require('../models/ReportTemplate');
const ReportVerification = require('../models/ReportVerification');
const ScheduledReportSubscription = require('../models/ScheduledReportSubscription');
const Credential = require('../models/Credential');
const { DEFAULT_SCHEDULES } = require('../services/cronScheduler');
const { DEFAULT_BADGE_DEFINITIONS } = require('../utils/engagementMath');
const { DEFAULT_GRADE_BANDS } = require('../models/GradeScale');
const { trainLogisticRegression } = require('../utils/logisticRegression');

const seedData = async (shouldDisconnect = true) => {
  try {
    console.log('[Seed] Starting database seeding process...');
    if (mongoose.connection.readyState === 0) {
      await connectDB();
    }

    // Clear existing collections safely
    console.log('[Seed] Cleaning old sample data...');
    await Promise.all([
      AuditLog.deleteMany({}),
      LeaveRequest.deleteMany({}),
      AttendanceRecord.deleteMany({}),
      AttendanceSession.deleteMany({}),
      Subject.deleteMany({}),
      Student.deleteMany({}),
      Teacher.deleteMany({}),
      User.deleteMany({}),
      Campus.deleteMany({}),
      EligibilityRule.deleteMany({}),
      TimetableSlot.deleteMany({}),
      AcademicEvent.deleteMany({}),
      CounsellingNote.deleteMany({}),
      QrAttendanceToken.deleteMany({}),
      BiometricCheckin.deleteMany({}),
      AttendanceCorrection.deleteMany({}),
      FacultySubstitution.deleteMany({}),
      NotificationLog.deleteMany({}),
      JobRun.deleteMany({}),
      CronSchedule.deleteMany({}),
      IdempotencyRecord.deleteMany({}),
      FraudAlert.deleteMany({}),
      FraudSettings.deleteMany({}),
      FaceEmbedding.deleteMany({}),
      LivenessChallenge.deleteMany({}),
      Badge.deleteMany({}),
      StudentBadge.deleteMany({}),
      StudentGoal.deleteMany({}),
      Assessment.deleteMany({}),
      MarkEntry.deleteMany({}),
      GradeScale.deleteMany({}),
      SemesterResult.deleteMany({}),
      ArchivedRecord.deleteMany({}),
      MlModelVersion.deleteMany({}),
      AiPolicySettings.deleteMany({}),
      Announcement.deleteMany({}),
      MessageThread.deleteMany({}),
      PtmSlot.deleteMany({}),
      PushSubscription.deleteMany({}),
      NotificationPreference.deleteMany({}),
      NotificationTemplate.deleteMany({}),
      ReportTemplate.deleteMany({}),
      ReportVerification.deleteMany({}),
      ScheduledReportSubscription.deleteMany({}),
      Credential.deleteMany({})
    ]);

    // 0. Create Main Campus & Default Eligibility Rule
    const mainCampus = await Campus.create({
      name: 'Main Engineering Campus',
      code: 'MAIN-01',
      address: 'University Academic Campus, Bengaluru',
      academicYear: '2026-2027',
      defaultEligibilityThreshold: 75,
      geofence: { lat: 13.0306, lng: 77.5649, radiusMeters: 500 },
      faceMatchConfig: {
        matchThreshold: 80,
        reviewThreshold: 60,
        maxRetryAttempts: 3,
        minLightingScore: 30,
        requireLiveness: true
      }
    });

    await EligibilityRule.create({
      campusId: mainCampus._id,
      scope: 'institution',
      minPercentage: 75,
      condonationMinPercentage: 65,
      description: 'University Standard Minimum Attendance Criterion (75%)'
    });

    // 1. Create Administrator & HoD
    console.log('[Seed] Creating Administrator & HoD accounts...');
    const adminPasswordHash = await User.hashPassword('admin123');
    const adminUser = await User.create({
      name: 'System Administrator',
      email: 'admin@college.edu',
      passwordHash: adminPasswordHash,
      role: 'admin',
      department: 'Computer Science & Engineering',
      campusId: mainCampus._id
    });

    const hodPasswordHash = await User.hashPassword('hod123');
    await User.create({
      name: 'Dr. Meenakshi Verma (HoD CSE)',
      email: 'hod.cse@college.edu',
      passwordHash: hodPasswordHash,
      role: 'hod',
      department: 'Computer Science & Engineering',
      campusId: mainCampus._id
    });

    // 2. Create Teachers and their User accounts
    console.log('[Seed] Creating Teacher accounts...');
    const teacherPasswordHash = await User.hashPassword('teacher123');

    const teacherConfigs = [
      {
        name: 'Prof. Rajesh Sharma',
        email: 'prof.sharma@college.edu',
        department: 'Computer Science & Engineering',
        phone: '+91 98765 43210'
      },
      {
        name: 'Dr. Priya Patel',
        email: 'prof.patel@college.edu',
        department: 'Computer Science & Engineering',
        phone: '+91 98765 43211'
      },
      {
        name: 'Prof. Suresh Kumar',
        email: 'prof.suresh@college.edu',
        department: 'Information Science & Engineering',
        phone: '+91 98765 43212'
      }
    ];

    const teacherDocs = [];
    for (const t of teacherConfigs) {
      const user = await User.create({
        name: t.name,
        email: t.email,
        passwordHash: teacherPasswordHash,
        role: 'teacher',
        department: t.department
      });

      const teacher = await Teacher.create({
        name: t.name,
        email: t.email,
        department: t.department,
        phone: t.phone,
        userId: user._id,
        assignedSubjects: []
      });

      teacherDocs.push(teacher);
    }

    // 3. Create Subjects
    console.log('[Seed] Creating Subjects...');
    const subjectsData = [
      {
        subjectName: 'Database Management Systems',
        subjectCode: 'CS501',
        department: 'Computer Science & Engineering',
        semester: 5,
        section: 'A',
        teacherId: teacherDocs[0]._id
      },
      {
        subjectName: 'Computer Networks',
        subjectCode: 'CS502',
        department: 'Computer Science & Engineering',
        semester: 5,
        section: 'A',
        teacherId: teacherDocs[0]._id
      },
      {
        subjectName: 'Software Engineering',
        subjectCode: 'CS503',
        department: 'Computer Science & Engineering',
        semester: 5,
        section: 'A',
        teacherId: teacherDocs[1]._id
      },
      {
        subjectName: 'Web Technologies',
        subjectCode: 'CS504',
        department: 'Computer Science & Engineering',
        semester: 5,
        section: 'B',
        teacherId: teacherDocs[1]._id
      },
      {
        subjectName: 'Data Structures & Algorithms',
        subjectCode: 'IS501',
        department: 'Information Science & Engineering',
        semester: 5,
        section: 'A',
        teacherId: teacherDocs[2]._id
      }
    ];

    const subjectDocs = await Subject.insertMany(subjectsData);

    // Link assigned subjects to teachers
    await Teacher.findByIdAndUpdate(teacherDocs[0]._id, {
      assignedSubjects: [subjectDocs[0]._id, subjectDocs[1]._id]
    });
    await Teacher.findByIdAndUpdate(teacherDocs[1]._id, {
      assignedSubjects: [subjectDocs[2]._id, subjectDocs[3]._id]
    });
    await Teacher.findByIdAndUpdate(teacherDocs[2]._id, {
      assignedSubjects: [subjectDocs[4]._id]
    });

    // 4. Create 35 Students with realistic profiles
    console.log('[Seed] Creating 35 Students (default password: student123)...');
    const studentPasswordHash = await Student.hashPassword('student123');
    const rawStudents = [
      // Top Attendance tier (>90%)
      {
        name: 'Aarav Sharma',
        usn: '1MS21CS001',
        sem: 5,
        sec: 'A',
        dept: 'Computer Science & Engineering',
        targetTier: 'high'
      },
      {
        name: 'Ananya Rao',
        usn: '1MS21CS002',
        sem: 5,
        sec: 'A',
        dept: 'Computer Science & Engineering',
        targetTier: 'high'
      },
      {
        name: 'Rohan Verma',
        usn: '1MS21CS003',
        sem: 5,
        sec: 'A',
        dept: 'Computer Science & Engineering',
        targetTier: 'high'
      },
      {
        name: 'Tanvi Deshmukh',
        usn: '1MS21CS004',
        sem: 5,
        sec: 'A',
        dept: 'Computer Science & Engineering',
        targetTier: 'high'
      },
      {
        name: 'Pooja Hegde',
        usn: '1MS21CS005',
        sem: 5,
        sec: 'A',
        dept: 'Computer Science & Engineering',
        targetTier: 'high'
      },
      {
        name: 'Aditi Joshi',
        usn: '1MS21CS006',
        sem: 5,
        sec: 'A',
        dept: 'Computer Science & Engineering',
        targetTier: 'high'
      },
      {
        name: 'Manish Pandey',
        usn: '1MS21CS007',
        sem: 5,
        sec: 'A',
        dept: 'Computer Science & Engineering',
        targetTier: 'high'
      },
      {
        name: 'Siddharth Jain',
        usn: '1MS21CS008',
        sem: 5,
        sec: 'A',
        dept: 'Computer Science & Engineering',
        targetTier: 'high'
      },

      // Good Attendance tier (75% - 89%)
      {
        name: 'Karthik Reddy',
        usn: '1MS21CS009',
        sem: 5,
        sec: 'A',
        dept: 'Computer Science & Engineering',
        targetTier: 'medium'
      },
      {
        name: 'Divya Nair',
        usn: '1MS21CS010',
        sem: 5,
        sec: 'A',
        dept: 'Computer Science & Engineering',
        targetTier: 'medium'
      },
      {
        name: 'Neha Kulkarni',
        usn: '1MS21CS011',
        sem: 5,
        sec: 'A',
        dept: 'Computer Science & Engineering',
        targetTier: 'medium'
      },
      {
        name: 'Aditya Sen',
        usn: '1MS21CS012',
        sem: 5,
        sec: 'A',
        dept: 'Computer Science & Engineering',
        targetTier: 'medium'
      },
      {
        name: 'Shreya Iyer',
        usn: '1MS21CS013',
        sem: 5,
        sec: 'A',
        dept: 'Computer Science & Engineering',
        targetTier: 'medium'
      },
      {
        name: 'Gautam Menon',
        usn: '1MS21CS014',
        sem: 5,
        sec: 'A',
        dept: 'Computer Science & Engineering',
        targetTier: 'medium'
      },
      {
        name: 'Meera Pillai',
        usn: '1MS21CS015',
        sem: 5,
        sec: 'A',
        dept: 'Computer Science & Engineering',
        targetTier: 'medium'
      },
      {
        name: 'Harish R',
        usn: '1MS21CS016',
        sem: 5,
        sec: 'A',
        dept: 'Computer Science & Engineering',
        targetTier: 'medium'
      },
      {
        name: 'Varun Bhat',
        usn: '1MS21CS017',
        sem: 5,
        sec: 'A',
        dept: 'Computer Science & Engineering',
        targetTier: 'medium'
      },

      // Low Attendance tier (<75% - Alerts trigger!)
      {
        name: 'Rahul Gupta',
        usn: '1MS21CS018',
        sem: 5,
        sec: 'A',
        dept: 'Computer Science & Engineering',
        targetTier: 'low'
      },
      {
        name: 'Vikram Singh',
        usn: '1MS21CS019',
        sem: 5,
        sec: 'A',
        dept: 'Computer Science & Engineering',
        targetTier: 'low'
      },
      {
        name: 'Sneha Patil',
        usn: '1MS21CS020',
        sem: 5,
        sec: 'A',
        dept: 'Computer Science & Engineering',
        targetTier: 'critical'
      },
      {
        name: 'Yashwanth Gowda',
        usn: '1MS21CS021',
        sem: 5,
        sec: 'A',
        dept: 'Computer Science & Engineering',
        targetTier: 'low'
      },
      {
        name: 'Imran Khan',
        usn: '1MS21CS022',
        sem: 5,
        sec: 'A',
        dept: 'Computer Science & Engineering',
        targetTier: 'critical'
      },
      {
        name: 'Deepak V',
        usn: '1MS21CS023',
        sem: 5,
        sec: 'A',
        dept: 'Computer Science & Engineering',
        targetTier: 'low'
      },

      // Section B Students (Web Tech)
      {
        name: 'Akash Mehta',
        usn: '1MS21CS024',
        sem: 5,
        sec: 'B',
        dept: 'Computer Science & Engineering',
        targetTier: 'high'
      },
      {
        name: 'Kavya S',
        usn: '1MS21CS025',
        sem: 5,
        sec: 'B',
        dept: 'Computer Science & Engineering',
        targetTier: 'medium'
      },
      {
        name: 'Nikhil Roy',
        usn: '1MS21CS026',
        sem: 5,
        sec: 'B',
        dept: 'Computer Science & Engineering',
        targetTier: 'low'
      },
      {
        name: 'Bhavana M',
        usn: '1MS21CS027',
        sem: 5,
        sec: 'B',
        dept: 'Computer Science & Engineering',
        targetTier: 'high'
      },
      {
        name: 'Rishi Kapoor',
        usn: '1MS21CS028',
        sem: 5,
        sec: 'B',
        dept: 'Computer Science & Engineering',
        targetTier: 'medium'
      },
      {
        name: 'Swati Shenoy',
        usn: '1MS21CS029',
        sem: 5,
        sec: 'B',
        dept: 'Computer Science & Engineering',
        targetTier: 'critical'
      },

      // ISE Students (IS501)
      {
        name: 'Abhinav Bhat',
        usn: '1MS21IS001',
        sem: 5,
        sec: 'A',
        dept: 'Information Science & Engineering',
        targetTier: 'high'
      },
      {
        name: 'Chaitra Hegde',
        usn: '1MS21IS002',
        sem: 5,
        sec: 'A',
        dept: 'Information Science & Engineering',
        targetTier: 'medium'
      },
      {
        name: 'Dhruv Mittal',
        usn: '1MS21IS003',
        sem: 5,
        sec: 'A',
        dept: 'Information Science & Engineering',
        targetTier: 'high'
      },
      {
        name: 'Esha Mukherjee',
        usn: '1MS21IS004',
        sem: 5,
        sec: 'A',
        dept: 'Information Science & Engineering',
        targetTier: 'low'
      },
      {
        name: 'Farhan Zaidi',
        usn: '1MS21IS005',
        sem: 5,
        sec: 'A',
        dept: 'Information Science & Engineering',
        targetTier: 'medium'
      },
      {
        name: 'Gayatri Devi',
        usn: '1MS21IS006',
        sem: 5,
        sec: 'A',
        dept: 'Information Science & Engineering',
        targetTier: 'critical'
      }
    ];

    const studentDocs = [];
    for (let idx = 0; idx < rawStudents.length; idx++) {
      const s = rawStudents[idx];
      const internalScore =
        s.targetTier === 'high'
          ? 91
          : s.targetTier === 'medium'
            ? 80
            : s.targetTier === 'low'
              ? 62
              : 48;
      const student = await Student.create({
        name: s.name,
        usn: s.usn,
        passwordHash: studentPasswordHash,
        email: `${s.name.toLowerCase().replace(/[^a-z]/g, '.')}@college.edu`,
        parentEmail:
          idx === 0 ? 'parent.aarav@college.edu' : `parent.${s.usn.toLowerCase()}@college.edu`,
        department: s.dept,
        semester: s.sem,
        section: s.sec,
        campusId: mainCampus._id,
        rfidUid: `RFID-${s.usn}`,
        internalScore,
        phone: `+91 9${Math.floor(100000000 + Math.random() * 900000000)}`
      });
      student.targetTier = s.targetTier;
      studentDocs.push(student);
    }

    // Create sample Parent/Guardian account linked to 1MS21CS001 (Aarav Sharma) and 1MS21CS018 (Rahul Gupta)
    const parentPasswordHash = await User.hashPassword('parent123');
    await User.create({
      name: 'Vikram Sharma (Guardian)',
      email: 'parent.aarav@college.edu',
      passwordHash: parentPasswordHash,
      role: 'parent',
      department: 'Computer Science & Engineering',
      campusId: mainCampus._id,
      linkedStudents: [studentDocs[0]._id]
    });

    // 5. Create Attendance Sessions across the past 3 weeks
    console.log('[Seed] Creating Attendance Sessions and Records...');

    const getPastDate = (daysAgo) => {
      const d = new Date();
      d.setDate(d.getDate() - daysAgo);
      const year = d.getFullYear();
      const month = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      return {
        dateObj: d,
        dateString: `${year}-${month}-${day}`
      };
    };

    const sessionDays = [19, 18, 16, 15, 14, 12, 11, 9, 8, 7, 5, 2];

    let totalRecordsCount = 0;
    let totalSessionsCount = 0;

    for (const subj of subjectDocs) {
      const eligibleStudents = studentDocs.filter(
        (st) =>
          st.department === subj.department &&
          st.semester === subj.semester &&
          st.section === subj.section
      );

      if (eligibleStudents.length === 0) continue;

      for (const dayAgo of sessionDays) {
        const { dateObj, dateString } = getPastDate(dayAgo);

        const teacherObj = teacherDocs.find((t) => t._id.equals(subj.teacherId));
        const markedByUserId = teacherObj ? teacherObj.userId : adminUser._id;

        const subjIdx = subjectDocs.findIndex((s) => s._id.equals(subj._id));
        const periodNum = ((subjIdx + dayAgo) % 6) + 1;
        const startHr = periodNum <= 4 ? 8 + periodNum : 9 + periodNum;
        const delayMin = (subjIdx * 3 + (dayAgo % 4)) % 11;

        const session = new AttendanceSession({
          subjectId: subj._id,
          campusId: mainCampus._id,
          date: dateObj,
          dateString,
          department: subj.department,
          semester: subj.semester,
          section: subj.section,
          markedBy: markedByUserId,
          periodNumber: periodNum,
          scheduledStartTime: `${String(startHr).padStart(2, '0')}:00`,
          room: `Block-A ${301 + subjIdx}`,
          startDelayMinutes: delayMin,
          remarks: `Regular lecture session for ${subj.subjectCode}`
        });

        let present = 0;
        let absent = 0;
        let leave = 0;

        const recordsToInsert = [];

        for (const st of eligibleStudents) {
          let status = 'Present';

          const rand = Math.random();
          if (st.targetTier === 'high') {
            if (rand < 0.94) status = 'Present';
            else if (rand < 0.97) status = 'Leave';
            else status = 'Absent';
          } else if (st.targetTier === 'medium') {
            if (rand < 0.81) status = 'Present';
            else if (rand < 0.86) status = 'Leave';
            else status = 'Absent';
          } else if (st.targetTier === 'low') {
            if (rand < 0.62) status = 'Present';
            else if (rand < 0.69) status = 'Leave';
            else status = 'Absent';
          } else {
            if (rand < 0.42) status = 'Present';
            else if (rand < 0.48) status = 'Leave';
            else status = 'Absent';
          }

          if (status === 'Present') present++;
          else if (status === 'Absent') absent++;
          else leave++;

          recordsToInsert.push({
            sessionId: session._id,
            studentId: st._id,
            subjectId: subj._id,
            date: dateObj,
            dateString,
            status,
            markedAt: dateObj,
            remarks: status === 'Leave' ? 'Approved medical/event leave' : ''
          });
        }

        session.totalStudents = eligibleStudents.length;
        session.presentCount = present;
        session.absentCount = absent;
        session.leaveCount = leave;

        await session.save();
        totalSessionsCount++;

        await AttendanceRecord.insertMany(recordsToInsert);
        totalRecordsCount += recordsToInsert.length;
      }
    }

    // 6. Seed sample Leave Requests and Audit Logs
    const todayStr = getPastDate(0).dateString;
    const yesterdayStr = getPastDate(1).dateString;
    const tomorrowDate = new Date();
    tomorrowDate.setDate(tomorrowDate.getDate() + 1);
    const tomorrowStr = `${tomorrowDate.getFullYear()}-${String(tomorrowDate.getMonth() + 1).padStart(2, '0')}-${String(tomorrowDate.getDate()).padStart(2, '0')}`;

    await LeaveRequest.insertMany([
      {
        studentId: studentDocs[17]._id, // Rahul Gupta
        subjectId: subjectDocs[0]._id,
        startDate: todayStr,
        endDate: tomorrowStr,
        leaveType: 'Medical',
        reason: 'Viral fever medical rest advised by campus clinic doctor.',
        status: 'Pending'
      },
      {
        studentId: studentDocs[8]._id, // Karthik Reddy
        subjectId: null,
        startDate: yesterdayStr,
        endDate: todayStr,
        leaveType: 'Academic / Event',
        reason: 'Representing department in Inter-College Hackathon 2026.',
        status: 'Approved',
        reviewedBy: adminUser._id,
        reviewRemarks: 'Approved with official event participation certificate.',
        reviewedAt: new Date()
      }
    ]);

    // 7. Seed Smart Timetable, Academic Calendar Events, and Sample Counselling Note
    const currentDay = new Date().getDay();
    const timetablePayload = subjectDocs.map((subj, idx) => ({
      campusId: mainCampus._id,
      subjectId: subj._id,
      teacherId: subj.teacherId,
      dayOfWeek: idx % 2 === 0 ? currentDay : (currentDay + 1) % 7,
      startTime: `${String(9 + idx).padStart(2, '0')}:00`,
      endTime: `${String(10 + idx).padStart(2, '0')}:00`,
      room: `Block-A ${301 + idx}`,
      department: subj.department,
      semester: subj.semester,
      section: subj.section
    }));
    await TimetableSlot.insertMany(timetablePayload);

    const nextWeekDate = new Date();
    nextWeekDate.setDate(nextWeekDate.getDate() + 7);
    const nextWeekStr = `${nextWeekDate.getFullYear()}-${String(nextWeekDate.getMonth() + 1).padStart(2, '0')}-${String(nextWeekDate.getDate()).padStart(2, '0')}`;

    await AcademicEvent.insertMany([
      {
        campusId: mainCampus._id,
        title: 'Internal Assessment Test II',
        eventType: 'Exam',
        startDate: nextWeekStr,
        endDate: nextWeekStr,
        description: 'Minimum 75% attendance required for hall ticket eligibility.'
      },
      {
        campusId: mainCampus._id,
        title: 'Attendance Condonation Application Deadline',
        eventType: 'Deadline',
        startDate: tomorrowStr,
        endDate: tomorrowStr,
        description: 'Submit supporting medical certificates via Student Portal.'
      },
      {
        campusId: mainCampus._id,
        title: 'Institutional Academic Holiday',
        eventType: 'Holiday',
        startDate: nextWeekStr,
        endDate: nextWeekStr,
        description: 'Campus closed — excluded from Recovery Plan working days.'
      }
    ]);

    await Badge.insertMany(DEFAULT_BADGE_DEFINITIONS);
    await Student.findByIdAndUpdate(studentDocs[0]._id, {
      $set: {
        engagementPrefs: {
          leaderboardOptIn: true,
          anonymizedAlias: true,
          displayAlias: 'CampusAce',
          weeklyRecapNotifications: true
        }
      }
    });

    await CounsellingNote.create({
      studentId: studentDocs[17]._id, // Rahul Gupta
      authorId: adminUser._id,
      authorName: adminUser.name,
      authorRole: 'admin',
      category: 'Counselling',
      notes: 'Met with student regarding low attendance trajectory (<75%). Reviewed recovery plan.',
      commitment: 'Student committed to attending all morning lectures for the next 3 weeks.',
      followUpDate: nextWeekStr
    });

    await CronSchedule.insertMany(
      DEFAULT_SCHEDULES.map((sched) => ({
        ...sched,
        campusId: mainCampus._id,
        updatedBy: adminUser._id
      }))
    );

    await JobRun.create({
      jobId: 'seed-initial-risk-check',
      name: 'ai.risk.recalculate',
      driver: 'in-process',
      status: 'completed',
      attempts: 1,
      maxAttempts: 3,
      payload: { campusId: mainCampus._id },
      result: { totalEvaluated: studentDocs.length, recalculatedAt: new Date().toISOString() },
      startedAt: new Date(Date.now() - 1200),
      completedAt: new Date(),
      durationMs: 1200,
      triggeredBy: adminUser._id,
      triggeredByName: adminUser.name,
      campusId: mainCampus._id
    });

    await FraudSettings.create({
      campusId: mainCampus._id,
      alertThreshold: 40,
      highSeverityThreshold: 70,
      maxFacultyDistanceMeters: 100,
      ipClusterWindowSeconds: 5,
      maxTravelSpeedKmh: 120,
      defaultRotationIntervalSeconds: 20,
      requireProximityChallengeByDefault: false,
      enforceDeviceBinding: true,
      updatedBy: adminUser._id
    });

    // 8. Seed Campus GradeScale, Sample Assessments (IA1/IA2/Assignment + CO/PO), MarkEntries & Prior SemesterResults
    console.log('[Seed] Creating GradeScale, Assessments, MarkEntries & SemesterResults...');
    await GradeScale.create({
      campusId: mainCampus._id,
      name: 'Standard 10-Point CBCS Scale',
      passPercentage: 40,
      bands: DEFAULT_GRADE_BANDS,
      updatedBy: adminUser._id
    });

    const seedAssessments = [];
    const ia1Date = getPastDate(14);
    const ia2Date = getPastDate(4);
    const assignDate = getPastDate(9);

    for (const subj of subjectDocs) {
      const teacherObj = teacherDocs.find((t) => t._id.equals(subj.teacherId));
      const creatorId = teacherObj ? teacherObj.userId : adminUser._id;

      const created = await Assessment.insertMany([
        {
          campusId: mainCampus._id,
          subjectId: subj._id,
          department: subj.department,
          semester: subj.semester,
          section: subj.section,
          title: `${subj.subjectCode} Internal Assessment 1`,
          type: 'IA1',
          maxMarks: 30,
          weight: 40,
          date: ia1Date.dateObj,
          dateString: ia1Date.dateString,
          coPoEnabled: true,
          courseOutcomes: ['CO1'],
          programOutcomes: ['PO1', 'PO2'],
          coAttainmentTargetPct: 65,
          locked: true,
          lockedBy: adminUser._id,
          lockedByName: adminUser.name,
          lockedAt: new Date(),
          createdBy: creatorId
        },
        {
          campusId: mainCampus._id,
          subjectId: subj._id,
          department: subj.department,
          semester: subj.semester,
          section: subj.section,
          title: `${subj.subjectCode} Internal Assessment 2`,
          type: 'IA2',
          maxMarks: 30,
          weight: 40,
          date: ia2Date.dateObj,
          dateString: ia2Date.dateString,
          coPoEnabled: true,
          courseOutcomes: ['CO2'],
          programOutcomes: ['PO2', 'PO3'],
          coAttainmentTargetPct: 65,
          locked: false,
          createdBy: creatorId
        },
        {
          campusId: mainCampus._id,
          subjectId: subj._id,
          department: subj.department,
          semester: subj.semester,
          section: subj.section,
          title: `${subj.subjectCode} Practical Assignment`,
          type: 'Assignment',
          maxMarks: 20,
          weight: 20,
          date: assignDate.dateObj,
          dateString: assignDate.dateString,
          coPoEnabled: false,
          locked: false,
          createdBy: creatorId
        }
      ]);
      seedAssessments.push(...created);
    }

    const markEntriesToInsert = [];
    for (const assess of seedAssessments) {
      const eligibleStudents = studentDocs.filter(
        (st) =>
          st.department === assess.department &&
          st.semester === assess.semester &&
          st.section === assess.section
      );
      for (let i = 0; i < eligibleStudents.length; i++) {
        const st = eligibleStudents[i];
        let baseRatio = 0.85;
        if (st.targetTier === 'high') baseRatio = 0.86 + (i % 5) * 0.025;
        else if (st.targetTier === 'medium') baseRatio = 0.72 + (i % 5) * 0.025;
        else if (st.targetTier === 'low') baseRatio = 0.52 + (i % 4) * 0.03;
        else baseRatio = 0.34 + (i % 4) * 0.03;

        // Give critical students a slightly declining IA2 vs IA1 trend for AI trajectory demo
        if (assess.type === 'IA2' && st.targetTier === 'critical') {
          baseRatio = Math.max(0.2, baseRatio - 0.1);
        } else if (assess.type === 'IA2' && st.targetTier === 'high') {
          baseRatio = Math.min(0.98, baseRatio + 0.04);
        }

        const rawMarks = Math.min(
          assess.maxMarks,
          Math.max(0, Math.round(assess.maxMarks * baseRatio))
        );
        markEntriesToInsert.push({
          campusId: mainCampus._id,
          assessmentId: assess._id,
          subjectId: assess.subjectId,
          studentId: st._id,
          marks: rawMarks,
          absentFlag: false,
          remarks: '',
          enteredBy: assess.createdBy
        });
      }
    }
    await MarkEntry.insertMany(markEntriesToInsert);

    // Seed prior Semester 4 results for CGPA continuity
    await SemesterResult.insertMany(
      studentDocs.map((st) => {
        const priorSgpa =
          st.targetTier === 'high'
            ? 9.1
            : st.targetTier === 'medium'
              ? 8.1
              : st.targetTier === 'low'
                ? 6.6
                : 5.4;
        return {
          campusId: mainCampus._id,
          studentId: st._id,
          department: st.department,
          semester: Math.max(1, st.semester - 1),
          academicYear: '2025-2026',
          sgpa: priorSgpa,
          cgpa: priorSgpa,
          totalCredits: 20,
          subjects: [],
          finalized: true
        };
      })
    );

    // 9. Seed Archived Semesters (ML Training Data), Initial Logistic Regression Model & AI Policy
    console.log('[Seed] Creating Archived Semesters, Logistic Regression Model & AI Policy...');
    const buildArchiveTranscripts = (offsetPct = 0) =>
      studentDocs.map((st, idx) => {
        const basePct =
          st.targetTier === 'high'
            ? 91 + (idx % 6)
            : st.targetTier === 'medium'
              ? 78 + (idx % 9)
              : st.targetTier === 'low'
                ? 62 + (idx % 9)
                : 44 + (idx % 12);
        const pct = Math.max(25, Math.min(99, basePct + offsetPct));
        const recentPct = Math.max(
          20,
          Math.min(
            100,
            pct + (st.targetTier === 'critical' ? -8 : st.targetTier === 'high' ? 2 : -2)
          )
        );
        const consec =
          st.targetTier === 'critical'
            ? 4 + (idx % 2)
            : st.targetTier === 'low'
              ? 2 + (idx % 2)
              : st.targetTier === 'medium'
                ? idx % 2
                : 0;
        const delta =
          st.targetTier === 'critical'
            ? -14
            : st.targetTier === 'low'
              ? -6
              : st.targetTier === 'high'
                ? 6
                : 1;
        const isDefaulter = pct < 75;
        return {
          usn: st.usn,
          name: st.name,
          section: st.section,
          totalEligible: 40,
          present: Math.round((pct / 100) * 40),
          absent: 40 - Math.round((pct / 100) * 40),
          leave: 2,
          percentage: pct,
          status: isDefaulter ? 'Low Attendance' : 'Eligible',
          internalScore: st.internalScore,
          recentWindowPercentage: recentPct,
          consecutiveAbsences: consec,
          assessmentDeltaPct: delta,
          thresholdPercentage: 75,
          finalDefaulter: isDefaulter
        };
      });

    const sem3Transcripts = buildArchiveTranscripts(-2);
    const sem4Transcripts = buildArchiveTranscripts(1);

    const summarizeArchive = (list) => ({
      totalStudents: list.length,
      averagePercentage: Number(
        (list.reduce((s, r) => s + r.percentage, 0) / Math.max(1, list.length)).toFixed(1)
      ),
      eligibleCount: list.filter((r) => !r.finalDefaulter).length,
      defaultersCount: list.filter((r) => r.finalDefaulter).length
    });

    await ArchivedRecord.insertMany([
      {
        campusId: mainCampus._id,
        academicYear: '2024-2025',
        department: 'Computer Science & Engineering',
        semester: 3,
        archivedBy: adminUser._id,
        archivedByName: adminUser.name,
        summaryStats: summarizeArchive(sem3Transcripts),
        studentTranscripts: sem3Transcripts
      },
      {
        campusId: mainCampus._id,
        academicYear: '2025-2026',
        department: 'Computer Science & Engineering',
        semester: 4,
        archivedBy: adminUser._id,
        archivedByName: adminUser.name,
        summaryStats: summarizeArchive(sem4Transcripts),
        studentTranscripts: sem4Transcripts
      }
    ]);

    const initialSamples = [...sem3Transcripts, ...sem4Transcripts].map((t) => ({
      currentPercentage: t.percentage,
      recentWindowPercentage: t.recentWindowPercentage,
      consecutiveAbsences: t.consecutiveAbsences,
      internalScore: t.internalScore,
      assessmentDeltaPct: t.assessmentDeltaPct,
      thresholdPercentage: t.thresholdPercentage,
      label: t.finalDefaulter ? 1 : 0
    }));
    const trainedInitial = trainLogisticRegression(initialSamples, {
      learningRate: 0.15,
      epochs: 400,
      l2Lambda: 0.05
    });

    await MlModelVersion.create({
      campusId: mainCampus._id,
      version: 'lr-v1.1',
      algorithm: 'logistic-regression',
      featureNames: trainedInitial.featureNames,
      weights: trainedInitial.weights,
      bias: trainedInitial.bias,
      scaler: trainedInitial.scaler,
      hyperparameters: trainedInitial.hyperparameters,
      trainingSampleCount: trainedInitial.trainingSampleCount,
      validationSampleCount: trainedInitial.validationSampleCount,
      archiveSourceCount: 2,
      metrics: trainedInitial.metrics,
      ruleBasedComparison: trainedInitial.ruleBasedComparison,
      featureImportance: trainedInitial.featureImportance,
      isActive: true,
      trainedBy: adminUser._id,
      trainedByName: adminUser.name,
      notes: 'Baseline Logistic Regression trained on Sem 3 & Sem 4 archives'
    });

    await AiPolicySettings.create({
      campusId: mainCampus._id,
      allowExternalPii: false,
      assistantEnabled: true,
      updatedBy: adminUser._id
    });

    // 10. Seed Targeted Announcements, Two-Way Thread, PTM Slots & Localized DLT Templates
    console.log('[Seed] Creating Announcements, Message Thread, PTM Slots & DLT Templates...');
    const ptmDate = new Date();
    ptmDate.setDate(ptmDate.getDate() + 4);
    const ptmDateStr = `${ptmDate.getFullYear()}-${String(ptmDate.getMonth() + 1).padStart(2, '0')}-${String(ptmDate.getDate()).padStart(2, '0')}`;

    await Announcement.insertMany([
      {
        campusId: mainCampus._id,
        title: 'CS501 DBMS Lab Internal Schedule (Sem 5 Sec A)',
        body: 'All CSE 5th Semester Section A students must bring signed observation books for the upcoming DBMS lab internal.',
        createdBy: teacherDocs[0].userId,
        createdByName: teacherDocs[0].name,
        createdByRole: 'teacher',
        targetRoles: ['student', 'parent'],
        targetDepartment: 'Computer Science & Engineering',
        targetSemester: 5,
        targetSection: 'A',
        targetSubjectId: subjectDocs[0]._id,
        pinned: true,
        acknowledgementRequired: true
      },
      {
        campusId: mainCampus._id,
        title: 'Campus Academic Calendar & PTM Window Open',
        body: 'Parents can now book Parent-Teacher Meeting slots directly from the Communications Hub and export calendar invites (.ics).',
        createdBy: adminUser._id,
        createdByName: adminUser.name,
        createdByRole: 'admin',
        targetRoles: ['all'],
        pinned: false,
        acknowledgementRequired: false
      }
    ]);

    await MessageThread.create({
      campusId: mainCampus._id,
      subject: 'Clarification on CS501 Attendance Roll Call',
      participantId: studentDocs[0]._id,
      participantRole: 'student',
      participantName: studentDocs[0].name,
      facultyId: teacherDocs[0].userId,
      facultyName: teacherDocs[0].name,
      department: 'Computer Science & Engineering',
      messages: [
        {
          senderId: studentDocs[0]._id,
          senderRole: 'student',
          senderName: studentDocs[0].name,
          body: 'Good morning Sir, could you confirm my attendance for Tuesday DBMS lab?'
        }
      ]
    });

    await PtmSlot.insertMany([
      {
        campusId: mainCampus._id,
        facultyId: teacherDocs[0].userId,
        facultyName: teacherDocs[0].name,
        department: 'Computer Science & Engineering',
        dateString: ptmDateStr,
        startTime: '10:00',
        endTime: '10:30',
        mode: 'In-Person',
        locationOrLink: 'CSE Block Room 302',
        status: 'available'
      },
      {
        campusId: mainCampus._id,
        facultyId: teacherDocs[1].userId,
        facultyName: teacherDocs[1].name,
        department: 'Computer Science & Engineering',
        dateString: ptmDateStr,
        startTime: '11:00',
        endTime: '11:30',
        mode: 'Online',
        locationOrLink: 'https://meet.college.edu/ptm-cse',
        status: 'available'
      }
    ]);

    await NotificationTemplate.insertMany([
      {
        campusId: mainCampus._id,
        key: 'ABSENCE_ALERT',
        name: 'Student Daily Absence Alert (TRAI DLT SMS)',
        channel: 'sms',
        dltTemplateId: '1107169000000000001',
        dltEntityId: '1101456789000012345',
        senderId: 'SMATTN',
        variables: ['student', 'subject', 'date'],
        translations: {
          en: {
            subject: 'Absence Alert',
            body: 'Dear Parent, {{student}} was marked absent in {{subject}} on {{date}}. - Smart Attendance'
          },
          hi: {
            subject: 'अनुपस्थिति अलर्ट',
            body: 'प्रिय अभिभावक, {{student}} को {{date}} को {{subject}} में अनुपस्थित चिह्नित किया गया। - स्मार्ट अटेंडेंस'
          },
          kn: {
            subject: 'ಗೈರುಹಾಜರಿ ಎಚ್ಚರಿಕೆ',
            body: 'ಪ್ರಿಯ ಪೋಷಕರೇ, {{date}} ರಂದು {{subject}} ತರಗತಿಯಲ್ಲಿ {{student}} ಗೈರುಹಾಜರಾಗಿದ್ದಾರೆ. - ಸ್ಮಾರ್ಟ್ ಅಟೆಂಡೆನ್ಸ್'
          }
        },
        updatedBy: adminUser._id
      },
      {
        campusId: mainCampus._id,
        key: 'PTM_REMINDER',
        name: 'Parent-Teacher Meeting Reminder (Email)',
        channel: 'email',
        variables: ['student', 'faculty', 'date', 'time', 'location'],
        translations: {
          en: {
            subject: 'PTM Reminder: {{date}} {{time}}',
            body: 'Reminder: Your PTM with {{faculty}} regarding {{student}} is scheduled on {{date}} at {{time}} ({{location}}).'
          },
          hi: {
            subject: 'पीटीएम रिमाइंडर: {{date}} {{time}}',
            body: 'रिमाइंडर: {{student}} के संबंध में {{faculty}} के साथ आपकी बैठक {{date}} को {{time}} ({{location}}) पर है।'
          },
          kn: {
            subject: 'ಪಿಟಿಎಂ ಜ್ಞಾಪನೆ: {{date}} {{time}}',
            body: 'ಜ್ಞಾಪನೆ: {{student}} ಕುರಿತು {{faculty}} ಅವರೊಂದಿಗೆ ಸಭೆ {{date}} ರಂದು {{time}} ({{location}}) ಕ್ಕೆ ನಿಗದಿಯಾಗಿದೆ.'
          }
        },
        updatedBy: adminUser._id
      }
    ]);

    const defaultRptTpl = await ReportTemplate.create({
      name: 'Weekly CSE Attendance Compliance Report',
      createdBy: adminUser._id,
      filters: { department: 'Computer Science & Engineering', semester: '5' },
      groupBy: 'department',
      scheduleFrequency: 'weekly'
    });

    await ScheduledReportSubscription.create({
      campusId: mainCampus._id,
      templateId: defaultRptTpl._id,
      templateName: defaultRptTpl.name,
      subscriberId: adminUser._id,
      subscriberName: adminUser.name,
      recipientEmail: 'hod.cse@college.edu',
      frequency: 'weekly',
      format: 'pdf',
      enabled: true
    });

    await AuditLog.create({
      actorId: adminUser._id,
      actorRole: 'admin',
      actorName: adminUser.name,
      actorIdentifier: adminUser.email,
      action: 'SYSTEM_SEEDED',
      targetType: 'System',
      details: `Seeded ${studentDocs.length} students, ${teacherDocs.length} teachers, ${subjectDocs.length} subjects, and ${totalSessionsCount} sessions.`
    });

    console.log('----------------------------------------------------');
    console.log('✅ DATABASE SEEDING COMPLETED SUCCESSFULLY!');
    console.log(`   - 1 Administrator created (admin@college.edu / admin123)`);
    console.log(`   - ${teacherDocs.length} Teachers created (password: teacher123)`);
    console.log(`   - ${studentDocs.length} Students created across 2 departments`);
    console.log(`   - ${subjectDocs.length} Subjects created`);
    console.log(`   - ${totalSessionsCount} Attendance Sessions created`);
    console.log(`   - ${totalRecordsCount} Individual Attendance Records inserted`);
    console.log('----------------------------------------------------');

    if (shouldDisconnect) {
      await disconnectDB();
      process.exit(0);
    }
  } catch (err) {
    console.error('[Seed Error] Failed to seed database:', err);
    if (shouldDisconnect) {
      await disconnectDB();
      process.exit(1);
    }
    throw err;
  }
};

if (require.main === module) {
  seedData(true);
}

module.exports = { seedData };
