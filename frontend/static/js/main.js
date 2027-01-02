// Application bootstrap: session restore, chrome switching, route table.
import { api, setCsrf, setOnUnauthorized } from './api.js';
import { state, homeFor, loadMeta } from './store.js';
import { setGuard, configureRouter, defineRoutes, startRouter, detachPage, navigate } from './router.js';
import { mountAuthChrome, mountShell } from './shell.js';
import { toast } from './ui.js';

import { loginPage, registerPage } from './pages/auth.js';
import { studentDashboardPage, staffDashboardPage } from './pages/dashboard.js';
import { mcqPage, shortPage, longPage, bankPage } from './pages/generator.js';
import { savedContentPage, historyPage, setDetailPage } from './pages/questionSets.js';
import { visualPage, savedDiagramsPage } from './pages/visual.js';
import { studentAssessmentsPage, studentResultPage } from './pages/assessments_student.js';
import { creatorPage, manageAssessmentsPage, participationPage, resultsPage } from './pages/assessments_staff.js';
import { profilePage } from './pages/profile.js';

const appRoot = document.getElementById('app');
let shell = null;
let authOutlet = null;
let mode = null;

function teardown() {
  if (shell) {
    try { shell.destroy(); } catch (e) { console.error(e); }
    shell = null;
  }
  authOutlet = null;
  document.querySelector('.exam-root')?.remove();
  document.body.classList.remove('modal-open');
  mode = null;
}

function ensure(route, path) {
  const want = state.user ? 'shell' : 'auth';
  if (mode !== want) {
    teardown();
    if (want === 'shell') {
      shell = mountShell(appRoot, {
        onLogout: () => {
          teardown();
          navigate('/login', { replace: true });
        },
      });
    } else {
      authOutlet = mountAuthChrome(appRoot);
    }
    mode = want;
  }
  if (want === 'shell') {
    shell.setActive(path);
    return shell.outlet;
  }
  return authOutlet;
}

function setTitle(title) {
  if (shell) shell.setTitle(title);
  else document.title = title ? `${title} · NUNMATHI` : 'NUNMATHI';
}

// When a session expires mid-use, drop back to the login screen cleanly.
setOnUnauthorized(() => {
  if (!state.user) return;
  setCsrf(null);
  state.user = null;
  state.ai = null;
  state.limits = null;
  detachPage();
  teardown();
  toast('Your session has expired. Please sign in again.', 'info');
  navigate('/login', { replace: true });
});

const routes = [
  // Public
  { path: '/login', public: true, page: loginPage, title: 'Sign in' },
  { path: '/register', public: true, page: registerPage, title: 'Create account' },

  // Student
  { path: '/student/dashboard', role: 'student', page: studentDashboardPage, title: 'Dashboard' },
  { path: '/student/mcq', role: 'student', page: mcqPage, title: 'MCQ Generator' },
  { path: '/student/short', role: 'student', page: shortPage, title: 'Short Answer Generator' },
  { path: '/student/long', role: 'student', page: longPage, title: 'Long Answer Generator' },
  { path: '/student/bank', role: 'student', page: bankPage, title: 'Question Bank' },
  { path: '/student/visual', role: 'student', page: visualPage, title: 'Visual Learning' },
  { path: '/student/assessments', role: 'student', page: studentAssessmentsPage, title: 'Assessments' },
  { path: '/student/assessments/result/:id', role: 'student', page: studentResultPage, title: 'Assessment Result' },
  { path: '/student/saved', role: 'student', page: savedContentPage, title: 'My Saved Content' },
  { path: '/student/history', role: 'student', page: historyPage, title: 'History' },
  { path: '/student/set/:id', role: 'student', page: setDetailPage, title: 'Question Set' },
  { path: '/student/profile', role: 'student', page: profilePage, title: 'Profile' },

  // Staff
  { path: '/staff/dashboard', role: 'staff', page: staffDashboardPage, title: 'Dashboard' },
  { path: '/staff/creator', role: 'staff', page: creatorPage, title: 'Assessment Creator' },
  { path: '/staff/creator/:id', role: 'staff', page: creatorPage, title: 'Edit Assessment' },
  { path: '/staff/assessments', role: 'staff', page: manageAssessmentsPage, title: 'Manage Assessments' },
  { path: '/staff/participation', role: 'staff', page: participationPage, title: 'Student Participation' },
  { path: '/staff/participation/:id', role: 'staff', page: participationPage, title: 'Student Participation' },
  { path: '/staff/results', role: 'staff', page: resultsPage, title: 'Results and Scores' },
  { path: '/staff/results/:id', role: 'staff', page: resultsPage, title: 'Results and Scores' },
  { path: '/staff/visual', role: 'staff', page: visualPage, title: 'Visual Learning' },
  { path: '/staff/saved-diagrams', role: 'staff', page: savedDiagramsPage, title: 'Saved Diagrams' },
  { path: '/staff/profile', role: 'staff', page: profilePage, title: 'Profile' },
];

async function boot() {
  try {
    const data = await api('/auth/me');
    state.user = data.user;
    setCsrf(data.csrf_token);
  } catch (e) {
    state.user = null;
    setCsrf(null);
  }
  if (state.user) await loadMeta();

  configureRouter({ ensure, setTitle });
  defineRoutes(routes);
  startRouter();
}

boot();

// Exposed for the visual editor's unsaved-changes handling.
export { setGuard };
