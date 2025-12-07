const { from } = require('../shared/nbs-db');

async function check() {
  const { data, error } = await from('candidate_sources').select('domain, display_name, platform_guess');
  if (error) {
    console.log('Error:', error.message);
  } else {
    console.log('Current sources in database:', data.length);
    console.log('');
    const byPlatform = {};
    data.forEach(s => {
      const p = s.platform_guess || 'Unknown';
      if (!byPlatform[p]) byPlatform[p] = [];
      byPlatform[p].push(s.domain);
    });
    Object.keys(byPlatform).sort().forEach(p => {
      console.log(p + ': ' + byPlatform[p].length);
    });
  }
  process.exit(0);
}

check();
