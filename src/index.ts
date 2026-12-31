const server = Bun.serve({
  port: 3000,
  routes: {},
});

console.log(`neisandb running at ${server.url}`);
