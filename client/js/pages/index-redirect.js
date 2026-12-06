// Entry Redirect Controller
(function () {
  const token = localStorage.getItem('token');
  const userStr = localStorage.getItem('user');
  let user = null;
  try {
    user = userStr ? JSON.parse(userStr) : null;
  } catch (e) {}

  if (token && user) {
    if (user.role === 'student') {
      window.location.replace('student-dashboard.html');
    } else if (user.role === 'parent') {
      window.location.replace('parent-dashboard.html');
    } else {
      window.location.replace('dashboard.html');
    }
  } else {
    window.location.replace('login.html');
  }
})();
