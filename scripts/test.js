import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { glob } from 'glob';
import { runQunitPuppeteer, printFailedTests } from 'node-qunit-puppeteer';
import { createServer, preprocessCSS, resolveConfig } from 'vite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const root = resolve(__dirname, '..');

const testFiles = glob.sync('test/*.html', { cwd: root });
const isCI = process.env.CI === 'true' || process.env.CI === '1';
const puppeteerArgs = [
	'--allow-file-access-from-files',
	...( isCI ? [ '--no-sandbox', '--disable-setuid-sandbox' ] : [] )
];

const combinedResults = { passed: 0, failed: 0, total: 0, runtime: 0, errors: 0 };

// Create and start Vite server (root = project root)
const startServer = async () => {
	const server = await createServer({
		root,
		server: {
			port: 8009
		},
	});
	await server.listen();

	const baseUrl = server.resolvedUrls?.local?.[0] || 'http://127.0.0.1:8009/';
	return { server, baseUrl };
};

// Run tests
const runTests = async (baseUrl) => {
	await Promise.all(
		testFiles.map(async (file) => {
			const qunitArgs = {
				targetUrl: new URL(file, baseUrl).href,
				timeout: 30000,
				redirectConsole: false,
				puppeteerArgs,
			};

			try {
				const result = await runQunitPuppeteer(qunitArgs);
				combinedResults.passed += result.stats.passed;
				combinedResults.failed += result.stats.failed;
				combinedResults.total += result.stats.total;
				combinedResults.runtime += result.stats.runtime;

				if (result.stats.failed > 0) {
					console.log(
						`${'!'} ${file} [${result.stats.passed}/${result.stats.total}] in ${
							result.stats.runtime
						}ms`.red
					);
					// QUnit timeout failures may omit source, but the reporter calls source.trim().
					for (const module of Object.values(result.modules)) {
						for (const test of module.tests) {
							for (const log of test.log || []) {
								log.source ??= '';
							}
						}
					}
					printFailedTests(result, console);
				} else {
					console.log(
						`${'✔'} ${file} [${result.stats.passed}/${result.stats.total}] in ${
							result.stats.runtime
						}ms`.green
					);
				}
			} catch (error) {
				combinedResults.errors += 1;
				console.error(`Error running tests for ${file}:`, error);
			}
		})
	);

	console.log(
		`\n${combinedResults.passed}/${combinedResults.total} tests passed, ${combinedResults.failed} failed, ${combinedResults.errors} errors, ${combinedResults.runtime}ms runtime`
	);

	return combinedResults.failed > 0 || combinedResults.errors > 0 ? 1 : 0;
};

// Main execution
(async () => {
	let server;

	try {
		// Compile a custom theme through package exports, without the dev server's reveal.js alias.
		const config = await resolveConfig({ configFile: false }, 'build');
		await preprocessCSS(`
			@use 'reveal.js/css/theme/template/mixins';
			@use 'reveal.js/css/theme/template/settings' with ($main-font-size: 36px);
			@use 'reveal.js/css/theme/template/theme.scss';
			.reveal { @include mixins.light-bg-text-color(#222); }
		`, resolve(root, 'test/custom-theme.scss'), config);

		const startedServer = await startServer();
		server = startedServer.server;

		process.exitCode = await runTests(startedServer.baseUrl);
	} catch (error) {
		console.error('An error occurred:', error);
		process.exitCode = 1;
	} finally {
		if (server) {
			await server.close();
		}
	}
})();
