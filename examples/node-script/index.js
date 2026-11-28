// Reads the API base URL from API_URL and prints the book titles.
const base = process.env.API_URL;
if (!base) {
  console.error('API_URL is not set. Run with: npx demo-mode run -- node index.js');
  process.exit(1);
}
const res = await fetch(`${base}/books`);
const books = await res.json();
for (const b of books) console.log(`- ${b.title}`);
