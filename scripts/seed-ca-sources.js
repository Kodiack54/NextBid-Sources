/**
 * Seed California Procurement Sources
 *
 * Populates nextsource_review_queue with CA federal, state, and local sources
 * Run with: node scripts/seed-ca-sources.js
 */

const { from } = require('../shared/nbs-db');

// ===========================================
// FEDERAL SOURCES
// ===========================================
const federalSources = [
  { domain: 'sam.gov', display_name: 'SAM.gov (Federal)' },
  { domain: 'gsaadvantage.gov', display_name: 'GSA Advantage' },
  { domain: 'gsa.gov/buying-selling', display_name: 'GSA Buying & Selling' },
  { domain: 'fbo.gov', display_name: 'FedBizOpps (Legacy)' },
  { domain: 'fpds.gov', display_name: 'Federal Procurement Data' },
  { domain: 'usaspending.gov', display_name: 'USA Spending' },
];

// ===========================================
// CALIFORNIA STATE SOURCES
// ===========================================
const stateSources = [
  { domain: 'caleprocure.ca.gov', display_name: 'CaleProcure (CA State)' },
  { domain: 'bidsync.com', display_name: 'BidSync' },
  { domain: 'publicpurchase.com', display_name: 'Public Purchase' },
  { domain: 'bidexpress.com', display_name: 'Bid Express' },
  { domain: 'planetbids.com', display_name: 'PlanetBids' },
  { domain: 'caltrans.ca.gov/business', display_name: 'Caltrans' },
  { domain: 'dgs.ca.gov/PD', display_name: 'CA Dept of General Services' },
  { domain: 'cde.ca.gov/fg/fo', display_name: 'CA Dept of Education' },
];

// ===========================================
// CALIFORNIA LOCAL SOURCES - MAJOR CITIES
// ===========================================
const majorCities = [
  { domain: 'lacity.org/doing-business', display_name: 'City of Los Angeles' },
  { domain: 'sandiego.gov/purchasing', display_name: 'City of San Diego' },
  { domain: 'sanjoseca.gov/your-government/departments/finance/purchasing', display_name: 'City of San Jose' },
  { domain: 'sf.gov/departments/office-contract-administration', display_name: 'City of San Francisco' },
  { domain: 'fresno.gov/finance/purchasing-division', display_name: 'City of Fresno' },
  { domain: 'cityofsacramento.org/Finance/Procurement', display_name: 'City of Sacramento' },
  { domain: 'longbeach.gov/finance/business-opportunities', display_name: 'City of Long Beach' },
  { domain: 'oaklandca.gov/departments/contracting-purchasing', display_name: 'City of Oakland' },
  { domain: 'bakersfieldcity.us/government/departments/finance', display_name: 'City of Bakersfield' },
  { domain: 'anaheim.net/731/Purchasing', display_name: 'City of Anaheim' },
  { domain: 'santa-ana.org/finance/purchasing', display_name: 'City of Santa Ana' },
  { domain: 'ci.riverside.ca.us/472/Purchasing', display_name: 'City of Riverside' },
  { domain: 'stocktonca.gov/government/departments/adminServices/purchasing.html', display_name: 'City of Stockton' },
  { domain: 'modestogov.com/198/Purchasing', display_name: 'City of Modesto' },
  { domain: 'fontana.org/204/Purchasing-Division', display_name: 'City of Fontana' },
  { domain: 'moval.org/departments/financial-services/purchasing', display_name: 'City of Moreno Valley' },
  { domain: 'glendaleca.gov/government/departments/finance/purchasing-services', display_name: 'City of Glendale' },
  { domain: 'huntingtonbeachca.gov/government/departments/finance/purchasing', display_name: 'City of Huntington Beach' },
  { domain: 'gardenagroveca.gov/city-departments/finance/purchasing', display_name: 'City of Garden Grove' },
  { domain: 'oceanside.ca.us/gov/fin/purchasing', display_name: 'City of Oceanside' },
  { domain: 'ranchocucamonga.gov/our-city/departments/finance/purchasing', display_name: 'City of Rancho Cucamonga' },
  { domain: 'ontarioca.gov/Finance/Purchasing', display_name: 'City of Ontario' },
  { domain: 'santa-clarita.com/city-hall/departments/finance/purchasing', display_name: 'City of Santa Clarita' },
  { domain: 'elkgrovecity.org/city_hall/departments_divisions/finance/purchasing', display_name: 'City of Elk Grove' },
  { domain: 'coronaca.gov/government/departments-divisions/finance/purchasing', display_name: 'City of Corona' },
  { domain: 'ci.lancaster.ca.us/358/Purchasing', display_name: 'City of Lancaster' },
  { domain: 'ci.palmdale.ca.us/departments/finance/purchasing', display_name: 'City of Palmdale' },
  { domain: 'salinas.ca.us/finance/purchasing.cfm', display_name: 'City of Salinas' },
  { domain: 'ci.pomona.ca.us/index.php/finance/purchasing', display_name: 'City of Pomona' },
  { domain: 'ci.escondido.ca.us/departments/finance-department/purchasing', display_name: 'City of Escondido' },
  { domain: 'cityofsunnyvale.us/departments/Finance/Purchasing', display_name: 'City of Sunnyvale' },
  { domain: 'cityofpasadena.net/finance/purchasing', display_name: 'City of Pasadena' },
  { domain: 'ci.torrance.ca.us/296/Purchasing', display_name: 'City of Torrance' },
  { domain: 'roseville.ca.us/government/departments/finance/purchasing', display_name: 'City of Roseville' },
  { domain: 'cityofrc.us/cityhall/finance/purchasing', display_name: 'City of Rancho Cordova' },
  { domain: 'ci.fullerton.ca.us/gov/departments/finance/purchasing.asp', display_name: 'City of Fullerton' },
  { domain: 'ci.orange.ca.us/328/Purchasing', display_name: 'City of Orange' },
  { domain: 'cityofvista.com/departments/finance/purchasing', display_name: 'City of Vista' },
  { domain: 'ci.thousand-oaks.ca.us/departments/finance/purchasing', display_name: 'City of Thousand Oaks' },
  { domain: 'ci.concord.ca.us/page.asp?pid=150', display_name: 'City of Concord' },
  { domain: 'simivalley.org/departments/finance/purchasing', display_name: 'City of Simi Valley' },
  { domain: 'santaclaraca.gov/government/departments/finance/purchasing', display_name: 'City of Santa Clara' },
  { domain: 'victorvilleca.gov/government/departments/finance/purchasing', display_name: 'City of Victorville' },
  { domain: 'ci.berkeley.ca.us/Finance/Purchasing.aspx', display_name: 'City of Berkeley' },
  { domain: 'cityofelcajon.us/your-government/departments/finance/purchasing', display_name: 'City of El Cajon' },
  { domain: 'cityofvallejo.net/city_hall/departments___divisions/finance/purchasing', display_name: 'City of Vallejo' },
  { domain: 'ci.downey.ca.us/services/doing-business/purchasing', display_name: 'City of Downey' },
  { domain: 'costamesaca.gov/city-government/city-departments/finance/purchasing', display_name: 'City of Costa Mesa' },
  { domain: 'cityofinglewood.org/293/Purchasing', display_name: 'City of Inglewood' },
  { domain: 'ci.carlsbad.ca.us/departments/finance/purchasing', display_name: 'City of Carlsbad' },
];

// ===========================================
// CALIFORNIA COUNTIES
// ===========================================
const counties = [
  { domain: 'lacounty.gov/business/doing-business-with-la-county', display_name: 'Los Angeles County' },
  { domain: 'sdcounty.ca.gov/dcss/bid_portal.html', display_name: 'San Diego County' },
  { domain: 'sccgov.org/sites/cpo', display_name: 'Santa Clara County' },
  { domain: 'acgov.org/gsa/purchasing', display_name: 'Alameda County' },
  { domain: 'ocgov.com/gov/ceo/purchasing', display_name: 'Orange County' },
  { domain: 'rivco.org/about-county/county-departments/purchasing-fleet-services', display_name: 'Riverside County' },
  { domain: 'sbcounty.gov/Purchasing', display_name: 'San Bernardino County' },
  { domain: 'saccounty.net/Government/Purchasing', display_name: 'Sacramento County' },
  { domain: 'contracosta.ca.gov/8067/Purchasing', display_name: 'Contra Costa County' },
  { domain: 'fresnocountyca.gov/Departments/Internal-Services/Purchasing', display_name: 'Fresno County' },
  { domain: 'countyofkern.com/purchasing', display_name: 'Kern County' },
  { domain: 'sfgov.org/oca', display_name: 'San Francisco County' },
  { domain: 'ventura.org/general-services/purchasing', display_name: 'Ventura County' },
  { domain: 'sjgov.org/gsa/purchasing', display_name: 'San Joaquin County' },
  { domain: 'stancounty.com/gsa/purchasing', display_name: 'Stanislaus County' },
  { domain: 'sonomacounty.ca.gov/administrative-support-and-fiscal-services/general-services/purchasing', display_name: 'Sonoma County' },
  { domain: 'co.tulare.ca.us/government/gsa/purchasing-warehouse', display_name: 'Tulare County' },
  { domain: 'marincounty.org/depts/ar/divisions/purchasing', display_name: 'Marin County' },
  { domain: 'santacruzco.us/Purchasing', display_name: 'Santa Cruz County' },
  { domain: 'smcgov.org/ceo/purchasing', display_name: 'San Mateo County' },
  { domain: 'placer.ca.gov/Departments/Procurement', display_name: 'Placer County' },
  { domain: 'solano.com/government/departments/general_services/purchasing', display_name: 'Solano County' },
  { domain: 'co.monterey.ca.us/government/departments-a-h/administrative-office/purchasing', display_name: 'Monterey County' },
  { domain: 'countyofsb.org/purchasing', display_name: 'Santa Barbara County' },
  { domain: 'yolocounty.org/general-government/general-services/purchasing', display_name: 'Yolo County' },
];

// ===========================================
// CALIFORNIA SCHOOL DISTRICTS (LARGEST)
// ===========================================
const schoolDistricts = [
  { domain: 'achieve.lausd.net/procurement', display_name: 'Los Angeles USD' },
  { domain: 'sandi.net/staff/purchasing', display_name: 'San Diego USD' },
  { domain: 'fresnounified.org/dept/purchasing', display_name: 'Fresno USD' },
  { domain: 'sanjuan.edu/departments/purchasing', display_name: 'San Juan USD' },
  { domain: 'lbschools.net/Departments/Purchasing', display_name: 'Long Beach USD' },
  { domain: 'scusd.edu/purchasing-department', display_name: 'Sacramento City USD' },
  { domain: 'ousd.org/purchasing', display_name: 'Oakland USD' },
  { domain: 'sfusd.edu/departments/operations/contracts', display_name: 'San Francisco USD' },
  { domain: 'sausd.us/departments/purchasing', display_name: 'Santa Ana USD' },
  { domain: 'gusd.net/departments/purchasing', display_name: 'Glendale USD' },
  { domain: 'auhsd.us/departments/business-services/purchasing', display_name: 'Anaheim Union HSD' },
  { domain: 'cvesd.org/departments/purchasing', display_name: 'Chula Vista ESD' },
  { domain: 'powayusd.com/apps/pages/purchasing', display_name: 'Poway USD' },
  { domain: 'cajon-valley.us/departments/purchasing', display_name: 'Cajon Valley USD' },
  { domain: 'cnusd.k12.ca.us/departments/purchasing', display_name: 'Corona-Norco USD' },
  { domain: 'clovisusd.k12.ca.us/department/purchasing', display_name: 'Clovis USD' },
  { domain: 'asd.k12.ca.us/departments/purchasing', display_name: 'Antelope Valley USD' },
  { domain: 'hbuhsd.edu/departments/purchasing', display_name: 'Huntington Beach UHSD' },
  { domain: 'rialto.k12.ca.us/departments/purchasing', display_name: 'Rialto USD' },
  { domain: 'wcusd.org/page/purchasing', display_name: 'West Contra Costa USD' },
];

// ===========================================
// SPECIAL DISTRICTS & AGENCIES
// ===========================================
const specialDistricts = [
  { domain: 'bart.gov/about/business/procurement', display_name: 'BART' },
  { domain: 'metro.net/about/business', display_name: 'LA Metro' },
  { domain: 'mwdh2o.com/doing-business-with-mwd', display_name: 'Metropolitan Water District' },
  { domain: 'ladwp.com/ladwp/faces/ladwp/partners/p-busi/p-b-doingbusiness', display_name: 'LADWP' },
  { domain: 'octa.net/About-OCTA/Who-We-Are/Vendor-Services', display_name: 'OCTA' },
  { domain: 'sandag.org/index.asp?subclassid=4&classid=8', display_name: 'SANDAG' },
  { domain: 'vta.org/business-center/do-business-vta', display_name: 'VTA (Santa Clara)' },
  { domain: 'acwd.org/business/bids-rfps', display_name: 'Alameda County Water District' },
  { domain: 'emwd.org/doing-business-emwd', display_name: 'Eastern Municipal Water District' },
  { domain: 'ieua.org/do-business-with-us', display_name: 'Inland Empire Utilities Agency' },
  { domain: 'ocsd.com/about-us/business-opportunities', display_name: 'OC Sanitation District' },
  { domain: 'lacsd.org/business/vendor-opportunities', display_name: 'LA County Sanitation Districts' },
];

// ===========================================
// MAIN SEED FUNCTION
// ===========================================
async function seedSources() {
  console.log('🌱 Seeding California procurement sources...\n');

  const allSources = [
    ...federalSources.map(s => ({ ...s, platform_guess: 'Federal' })),
    ...stateSources.map(s => ({ ...s, platform_guess: 'State' })),
    ...majorCities.map(s => ({ ...s, platform_guess: 'City' })),
    ...counties.map(s => ({ ...s, platform_guess: 'County' })),
    ...schoolDistricts.map(s => ({ ...s, platform_guess: 'School District' })),
    ...specialDistricts.map(s => ({ ...s, platform_guess: 'Special District' })),
  ];

  // Add common fields
  // Note: 'name' field is required due to trigger that inserts into nextsource_candidate_sources
  const sourcesToInsert = allSources.map(s => ({
    ...s,
    name: s.display_name,  // Required by database trigger
    status: 'new',
    auth_required: false,
    created_at: new Date().toISOString()
  }));

  console.log(`📊 Total sources to seed: ${sourcesToInsert.length}`);
  console.log(`   - Federal: ${federalSources.length}`);
  console.log(`   - State: ${stateSources.length}`);
  console.log(`   - Cities: ${majorCities.length}`);
  console.log(`   - Counties: ${counties.length}`);
  console.log(`   - School Districts: ${schoolDistricts.length}`);
  console.log(`   - Special Districts: ${specialDistricts.length}`);
  console.log('');

  try {
    // Check for existing sources to avoid duplicates
    // Note: nextsource_review_queue is a VIEW - insert into nextsource_candidate_sources (the actual table)
    const { data: existing } = await from('candidate_sources').select('domain');
    const existingDomains = new Set((existing || []).map(e => e.domain));

    // Filter out duplicates
    const newSources = sourcesToInsert.filter(s => !existingDomains.has(s.domain));

    if (newSources.length === 0) {
      console.log('✅ All sources already exist in the queue. Nothing to add.');
      return;
    }

    console.log(`📝 Inserting ${newSources.length} new sources (${sourcesToInsert.length - newSources.length} already exist)...`);

    // Insert in batches of 50 into candidate_sources (the actual table behind the view)
    const batchSize = 50;
    let inserted = 0;

    for (let i = 0; i < newSources.length; i += batchSize) {
      const batch = newSources.slice(i, i + batchSize);
      const { data, error } = await from('candidate_sources').insert(batch).select();

      if (error) {
        console.error(`❌ Error inserting batch ${i / batchSize + 1}:`, error.message);
      } else {
        inserted += data.length;
        console.log(`   ✓ Batch ${Math.floor(i / batchSize) + 1}: ${data.length} sources`);
      }
    }

    console.log(`\n✅ Successfully seeded ${inserted} sources!`);
    console.log(`🔗 View at: http://localhost:3098/queue`);

  } catch (error) {
    console.error('❌ Seed failed:', error.message);
    process.exit(1);
  }
}

// Run the seeder
seedSources().then(() => {
  console.log('\n🎉 Done!');
  process.exit(0);
}).catch(err => {
  console.error('Fatal error:', err);
  process.exit(1);
});
