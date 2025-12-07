/**
 * Test insert into nextsource_review_queue
 */
const { from, table } = require('../shared/nbs-db');

async function testInsert() {
  console.log('Testing insert into:', table('review_queue'));

  const testSource = {
    domain: 'test-domain.gov',
    display_name: 'Test Domain',
    platform_guess: 'Federal',
    status: 'new',
    auth_required: false,
    created_at: new Date().toISOString()
  };

  console.log('Inserting:', testSource);

  const { data, error } = await from('review_queue')
    .insert(testSource)
    .select();

  if (error) {
    console.error('Error:', error);
  } else {
    console.log('Success:', data);

    // Clean up - delete the test record
    if (data && data[0]) {
      await from('review_queue').delete().eq('id', data[0].id);
      console.log('Cleaned up test record');
    }
  }
}

testInsert();
