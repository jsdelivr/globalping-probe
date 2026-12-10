const releaseNoteTypes = [
	{ type: 'feat', section: 'Features' },
	{ type: 'feature', section: 'Features' },
	{ type: 'fix', section: 'Bug Fixes' },
	{ type: 'perf', section: 'Performance Improvements' },
	{ type: 'revert', section: 'Reverts' },
	{ type: 'chore', section: 'Maintenance' },
	{ type: 'docs', section: 'Documentation', effect: 'hidden' },
	{ type: 'style', section: 'Styles', effect: 'hidden' },
	{ type: 'refactor', section: 'Code Refactoring', effect: 'hidden' },
	{ type: 'test', section: 'Tests', effect: 'hidden' },
	{ type: 'build', section: 'Build System', effect: 'hidden' },
	{ type: 'ci', section: 'Continuous Integration', effect: 'hidden' },
	{ type: 'misc', section: 'Miscellaneous', effect: 'hidden' },
];

module.exports = {
	branches: [ 'master' ],
	repositoryUrl: 'git@github.com:jsdelivr/globalping-probe.git',
	plugins: [
		[ '@semantic-release/commit-analyzer', {
			releaseRules: [
				{ breaking: true, release: 'major' },
				{ type: 'chore', release: 'patch' },
				{ type: 'misc', release: 'patch' },
			],
		}],
		[ '@semantic-release/release-notes-generator', {
			preset: 'conventionalcommits',
			presetConfig: {
				types: releaseNoteTypes,
			},
		}],
		[ '@semantic-release/github', {
			assets: [
				{ path: 'globalping-probe.bundle.tar.gz', label: 'globalping-probe.bundle.tar.gz' },
			],
		}],
		[ '@semantic-release/npm', {
			npmPublish: false,
		}],
		[ '@semantic-release/exec', {
			prepareCmd: 'tar -czf globalping-probe.bundle.tar.gz bin/ dist/ config/ node_modules/ package.json',
		}],
		[ '@semantic-release/git', {
			assets: [ 'package.json', 'package-lock.json' ],
			message: 'chore(release): [skip ci] bump version to ${nextRelease.version}',
		}],
	],
};
