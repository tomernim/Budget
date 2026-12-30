// Firebase Web App public configuration.
// Note: Firebase client config is safe in public repos — actual access control
// is enforced server-side by Firebase Auth (Google Sign-In) + Firestore Security Rules.
window.FIREBASE_CONFIG = {
  apiKey: 'AIzaSyAsfXmpiG4XYn_OVbS4xZ0deRVJUKq8rY4',
  authDomain: 'tomernimbudget.firebaseapp.com',
  projectId: 'tomernimbudget',
  storageBucket: 'tomernimbudget.firebasestorage.app',
  messagingSenderId: '680778010509',
  appId: '1:680778010509:web:d40d22d0befcff8e4df7c4'
};

// Firebase App Check (reCAPTCHA Enterprise) site key for Firebase AI Logic.
// תומר: הדבק כאן את מפתח האתר (Site Key) של reCAPTCHA Enterprise מתוך Firebase Console > App Check.
// Tomer: paste reCAPTCHA Enterprise site key from Firebase Console > App Check.
// Leave empty ('') to skip App Check initialization until configured.
window.BUDGET_APPCHECK_SITE_KEY = '6Le8elQuAAAAANK1e1ionQiYYow1lmwGrhoZ0gxQ';
