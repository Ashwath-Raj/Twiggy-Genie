// Static ESM dependencies run before the test body. Import this before server modules.
process.env.DB_PATH = ':memory:'
process.env.QUIET = '1'
