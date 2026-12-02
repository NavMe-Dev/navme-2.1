// Master portal auto-login bridge for port 3001
(function() {
  const params = new URLSearchParams(window.location.search);
  const auto = params.get('autologin');
  if (auto === 'superadmin') {
    const creds = {
      email: 'superadmin@navme.space',
      password: 'Superadmin',
      at: Date.now()
    };
    sessionStorage.setItem('navme_superadmin_session', JSON.stringify(creds));
    localStorage.setItem('navme_superadmin_session', JSON.stringify(creds));
  }
})();
