const { createClient } = require('@supabase/supabase-js');
require('dotenv').config();
const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);

async function deploy() {
  const sourceId = '85bf7ca6-7115-4f3b-a785-39fa8831bc58';  // 8831bc58 - City of Sacramento on PlanetBids

  // Get the source being deployed
  const { data: source, error: sourceError } = await supabase
    .from('nextsource_candidate_sources')
    .select('*')
    .eq('id', sourceId)
    .single();

  if (sourceError || !source) {
    console.log('Source not found');
    return;
  }

  console.log('Deploying:', source.display_name, source.domain);

  // Find other VALIDATED sources with the same display_name
  const { data: duplicates, error: dupError } = await supabase
    .from('nextsource_candidate_sources')
    .select('*')
    .eq('display_name', source.display_name)
    .eq('status', 'validated')
    .neq('id', sourceId);

  console.log('Found validated duplicates:', duplicates?.length || 0);
  duplicates?.forEach(d => console.log('  -', d.domain, '(' + d.status + ')'));

  // Build related_urls array from duplicates
  const relatedUrls = source.related_urls || [];

  for (const dup of (duplicates || [])) {
    const urlEntry = {
      domain: dup.domain,
      initial_url: dup.initial_url,
      listing_url: dup.listing_url,
      merged_from_id: dup.id,
      merged_at: new Date().toISOString()
    };
    relatedUrls.push(urlEntry);
  }

  console.log('Related URLs:', JSON.stringify(relatedUrls, null, 2));

  // Update the deployed source with related_urls
  const { error: updateError } = await supabase
    .from('nextsource_candidate_sources')
    .update({
      status: 'deployed',
      related_urls: relatedUrls,
      updated_at: new Date().toISOString()
    })
    .eq('id', sourceId);

  if (updateError) {
    console.error('Update error:', updateError);
    return;
  }

  // Archive the duplicate sources
  if ((duplicates || []).length > 0) {
    const dupIds = duplicates.map(d => d.id);
    const { error: archiveError } = await supabase
      .from('nextsource_candidate_sources')
      .update({
        status: 'merged',
        updated_at: new Date().toISOString()
      })
      .in('id', dupIds);

    if (archiveError) {
      console.error('Archive error:', archiveError);
    } else {
      console.log('Archived', dupIds.length, 'duplicate(s) - set to merged status');
    }
  }

  console.log('Deploy complete!');
}
deploy();
