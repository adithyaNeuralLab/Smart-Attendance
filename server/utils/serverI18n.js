/**
 * Server-Side Localization Catalog for Notifications (English, Hindi, Kannada)
 * Automatically falls back to English ('en') when a locale or key is missing.
 */

const SUPPORTED_LOCALES = ['en', 'hi', 'kn'];

const SERVER_MESSAGES = {
  en: {
    'notif.announcement.title': 'New Announcement: {{title}}',
    'notif.announcement.body': '{{author}} posted an announcement: {{snippet}}',
    'notif.message.title': 'New Message from {{sender}}',
    'notif.message.body': '{{subject}} — {{snippet}}',
    'notif.ptm.booked.title': 'PTM Slot Confirmed ({{date}})',
    'notif.ptm.booked.body':
      'Parent-Teacher Meeting with {{faculty}} is confirmed on {{date}} at {{time}} ({{mode}}).',
    'notif.ptm.reminder.title': 'PTM Reminder: {{date}} {{time}}',
    'notif.ptm.reminder.body':
      'Reminder: Your Parent-Teacher Meeting with {{faculty}} for {{student}} is scheduled on {{date}} at {{time}} ({{location}}).',
    'notif.absence.title': 'Absence Alert: {{subject}}',
    'notif.absence.body': '{{student}} was marked Absent in {{subject}} on {{date}}.',
    'notif.push.test.title': 'Web Push Active',
    'notif.push.test.body': 'Your device is subscribed to Smart Attendance alerts.'
  },
  hi: {
    'notif.announcement.title': 'नई घोषणा: {{title}}',
    'notif.announcement.body': '{{author}} ने एक घोषणा पोस्ट की: {{snippet}}',
    'notif.message.title': '{{sender}} से नया संदेश',
    'notif.message.body': '{{subject}} — {{snippet}}',
    'notif.ptm.booked.title': 'पीटीएम स्लॉट की पुष्टि ({{date}})',
    'notif.ptm.booked.body':
      '{{faculty}} के साथ अभिभावक-शिक्षक बैठक {{date}} को {{time}} ({{mode}}) पर सुनिश्चित है।',
    'notif.ptm.reminder.title': 'पीटीएम रिमाइंडर: {{date}} {{time}}',
    'notif.ptm.reminder.body':
      'रिमाइंडर: {{student}} के लिए {{faculty}} के साथ आपकी बैठक {{date}} को {{time}} ({{location}}) पर निर्धारित है।',
    'notif.absence.title': 'अनुपस्थिति अलर्ट: {{subject}}',
    'notif.absence.body': '{{student}} को {{date}} को {{subject}} में अनुपस्थित चिह्नित किया गया।',
    'notif.push.test.title': 'वेब पुश सक्रिय है',
    'notif.push.test.body': 'आपका डिवाइस स्मार्ट अटेंडेंस अलर्ट के लिए सब्सक्राइब हो गया है।'
  },
  kn: {
    'notif.announcement.title': 'ಹೊಸ ಪ್ರಕಟಣೆ: {{title}}',
    'notif.announcement.body': '{{author}} ಹೊಸ ಪ್ರಕಟಣೆಯನ್ನು ಪೋಸ್ಟ್ ಮಾಡಿದ್ದಾರೆ: {{snippet}}',
    'notif.message.title': '{{sender}} ಅವರಿಂದ ಹೊಸ ಸಂದೇಶ',
    'notif.message.body': '{{subject}} — {{snippet}}',
    'notif.ptm.booked.title': 'ಪಿಟಿಎಂ ಸ್ಲಾಟ್ ದೃಢೀಕರಿಸಲಾಗಿದೆ ({{date}})',
    'notif.ptm.booked.body':
      '{{faculty}} ಅವರೊಂದಿಗೆ ಪೋಷಕ-ಶಿಕ್ಷಕರ ಸಭೆ {{date}} ರಂದು {{time}} ({{mode}}) ಕ್ಕೆ ನಿಗದಿಯಾಗಿದೆ.',
    'notif.ptm.reminder.title': 'ಪಿಟಿಎಂ ಜ್ಞಾಪನೆ: {{date}} {{time}}',
    'notif.ptm.reminder.body':
      'ಜ್ಞಾಪನೆ: {{student}} ಅವರಿಗಾಗಿ {{faculty}} ಅವರೊಂದಿಗೆ ಸಭೆ {{date}} ರಂದು {{time}} ({{location}}) ಕ್ಕೆ ನಿಗದಿಯಾಗಿದೆ.',
    'notif.absence.title': 'ಗೈರುಹಾಜರಿ ಎಚ್ಚರಿಕೆ: {{subject}}',
    'notif.absence.body': '{{date}} ರಂದು {{subject}} ತರಗತಿಯಲ್ಲಿ {{student}} ಗೈರುಹಾಜರಾಗಿದ್ದಾರೆ.',
    'notif.push.test.title': 'ವೆಬ್ ಪುಶ್ ಸಕ್ರಿಯವಾಗಿದೆ',
    'notif.push.test.body': 'ನಿಮ್ಮ ಸಾಧನವು ಸ್ಮಾರ್ಟ್ ಅಟೆಂಡೆನ್ಸ್ ಎಚ್ಚರಿಕೆಗಳಿಗೆ ಚಂದಾದಾರವಾಗಿದೆ.'
  }
};

function resolveLocale(rawLocale) {
  const norm = String(rawLocale || 'en')
    .trim()
    .toLowerCase()
    .slice(0, 2);
  return SUPPORTED_LOCALES.includes(norm) ? norm : 'en';
}

function tServer(locale, key, vars = {}) {
  const loc = resolveLocale(locale);
  const template =
    (SERVER_MESSAGES[loc] && SERVER_MESSAGES[loc][key]) ||
    (SERVER_MESSAGES.en && SERVER_MESSAGES.en[key]) ||
    key;
  return String(template).replace(/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g, (_, k) =>
    vars[k] !== undefined && vars[k] !== null ? String(vars[k]) : ''
  );
}

module.exports = {
  SUPPORTED_LOCALES,
  SERVER_MESSAGES,
  resolveLocale,
  tServer
};
