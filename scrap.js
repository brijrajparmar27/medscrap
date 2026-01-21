const axios = require('axios');
const fs = require('fs');
const readline = require('readline');

// --- CONFIGURATION ---
const OUTPUT_FILE = 'drugs_data.json';
const SAVE_INTERVAL = 50;
const DELAY_MS = 200;
const MAX_RETRIES = 10; // Pause after this many consecutive failures

// Headers
const HEADERS = {
  accept: '/',
  'accept-language': 'en-GB,en;q=0.7',
  origin: 'https://dr.eka.care',
  priority: 'u=1, i',
  referer: 'https://dr.eka.care/',
  'sec-ch-ua': '"Not(A:Brand";v="8", "Chromium";v="144", "Brave";v="144"',
  'sec-ch-ua-mobile': '?0',
  'sec-ch-ua-platform': '"macOS"',
  'sec-fetch-dest': 'empty',
  'sec-fetch-mode': 'cors',
  'sec-fetch-site': 'same-site',
  'sec-gpc': '1',
  'user-agent':
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/144.0.0.0 Safari/537.36',
};

// --- STATE MANAGEMENT ---
let allDrugs = [];
let seenIds = new Set();
const alphabet = 'abcdefghijklmnopqrstuvwxyz'.split('');

// --- LOAD PREVIOUS DATA ---
if (fs.existsSync(OUTPUT_FILE)) {
  try {
    const raw = fs.readFileSync(OUTPUT_FILE);
    const data = JSON.parse(raw);
    if (data.drugs) {
      allDrugs = data.drugs;
      allDrugs.forEach((d) => seenIds.add(d.id));
      console.log(
        `[Startup] Loaded ${allDrugs.length} unique drugs from file.`,
      );
    }
  } catch (e) {
    console.log('[Startup] Could not parse existing file, starting fresh.');
  }
}

// --- HELPER FUNCTIONS ---
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const saveData = () => {
  fs.writeFileSync(
    OUTPUT_FILE,
    JSON.stringify({ total: allDrugs.length, drugs: allDrugs }, null, 2),
  );
  console.log(
    `\n[Backup] Progress saved. Total unique items: ${allDrugs.length}`,
  );
};

// --- PAUSE & RESUME LOGIC ---
function askToResume() {
  return new Promise((resolve) => {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
    });

    console.log(
      '\n\n=============================================================',
    );
    console.log(' CONNECTION LOST OR BLOCKED');
    console.log(
      '=============================================================',
    );
    console.log(' The script has failed 10 times in a row.');
    console.log(' 1. Check your internet connection.');
    console.log(' 2. Check if the URL is accessible in your browser.');
    console.log(' 3. Type "y" and press ENTER to resume retrying.');
    console.log(
      '=============================================================\n',
    );

    rl.question('Resume? (y): ', (answer) => {
      rl.close();
      if (answer.trim().toLowerCase() === 'y') {
        console.log('[Resuming] Restarting requests...');
        resolve(true);
      } else {
        console.log('[Wait] Invalid input. Press "y" to resume.');
        resolve(askToResume()); // Ask again recursively
      }
    });
  });
}

// --- FETCH WITH LOGIC ---
async function fetchWithRetry(query, attempt = 1) {
  const url = `https://mdb.eka.care/v1/drugs-and-labs?q=${query}&limit=100&show_custom=true&s_type=drug&flavour=dw`;

  try {
    const response = await axios.get(url, { headers: HEADERS, timeout: 10000 });
    return response.data.drugs || [];
  } catch (error) {
    const isLastAttempt = attempt >= MAX_RETRIES;
    const errorMessage = error.response
      ? `Status ${error.response.status}`
      : error.message;

    console.log(
      `\n[Fail] Query "${query}" failed (Attempt ${attempt}/${MAX_RETRIES}). Reason: ${errorMessage}`,
    );

    if (isLastAttempt) {
      saveData(); // Save data so nothing is lost while waiting
      await askToResume(); // PAUSE HERE until user says 'y'
      return fetchWithRetry(query, 1); // Restart attempts from 1
    } else {
      // Exponential backoff: Wait 2s, 4s, 6s...
      const waitTime = attempt * 1500;
      await sleep(waitTime);
      return fetchWithRetry(query, attempt + 1);
    }
  }
}

// --- MAIN LOOP ---
(async () => {
  console.log(`Starting scraper...`);

  // Generator for a...z, aa...zz, etc.
  async function* sequenceGenerator() {
    for (const c1 of alphabet) yield c1;
    for (const c1 of alphabet) for (const c2 of alphabet) yield `${c1}${c2}`;
    for (const c1 of alphabet)
      for (const c2 of alphabet)
        for (const c3 of alphabet) yield `${c1}${c2}${c3}`;
    for (const c1 of alphabet)
      for (const c2 of alphabet)
        for (const c3 of alphabet)
          for (const c4 of alphabet) yield `${c1}${c2}${c3}${c4}`;
  }

  let requestCount = 0;

  // We scan the generator to find where we left off based on logic if needed,
  // but since we save 'allDrugs', the "Seen IDs" check handles deduplication automatically.
  // If you want to skip queries entirely for speed on restart, we'd need to save the "last_query" string.
  // For now, re-running queries (fast) but not adding data (deduplication) is safer.

  for await (const query of sequenceGenerator()) {
    const drugs = await fetchWithRetry(query);

    let newCount = 0;
    drugs.forEach((drug) => {
      if (!seenIds.has(drug.id)) {
        seenIds.add(drug.id);
        allDrugs.push(drug);
        newCount++;
      }
    });

    // Print status on one line
    process.stdout.write(
      `\r[Query: ${query.padEnd(4)}] Found: ${drugs.length.toString().padEnd(3)} | New: ${newCount.toString().padEnd(3)} | Total: ${allDrugs.length}`,
    );

    await sleep(DELAY_MS);

    requestCount++;
    if (requestCount % SAVE_INTERVAL === 0) {
      // Async save to avoid blocking the visual loop too much
      fs.writeFileSync(
        OUTPUT_FILE,
        JSON.stringify({ total: allDrugs.length, drugs: allDrugs }, null, 2),
      );
    }
  }

  saveData();
  console.log('\nDone! Scraping complete.');
})();
