const ENV = 'tempBeta';

const envConfig = {
  tempBeta: require('./config.temp-beta'),
  dev: require('./config.dev'),
  prod: require('./config.prod')
};

// The release uses the HTTPS beta host. AI access and checkout require server capabilities.
module.exports = { ...envConfig[ENV], ISOLATED_SAVE_PROTOCOL: true, RELEASE_ID: 'rc-20261227.1' };
