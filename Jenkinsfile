pipeline {
  agent any
  stages {
    stage('Pruebas') {
      steps {
        script {
          docker.image('postgres:16').withRun('-e POSTGRES_PASSWORD=pg -e POSTGRES_DB=sentri_t') { db ->
            docker.image('node:22').inside("--link ${db.id}:db") {
              withEnv([
                "HOME=${env.WORKSPACE}", 'DB_HOST=db', 'DB_PORT=5432', 'DB_USERNAME=postgres',
                'DB_PASSWORD=pg', 'DB_DATABASE=sentri_t', 'DB_SSL=false', 'BOOTSTRAP_EMPTY_DB=true',
                'JWT_SECRET=clave-solo-para-pruebas-en-jenkins-0123456789abcdef'
              ]) {
                sh 'npm ci'
                sh 'npm run build'
                sh 'npm test'
                // espera a PostgreSQL y crea el esquema en la base desechable
                sh '''
                  for i in $(seq 1 30); do
                    node -e "require('net').connect(5432,'db').on('connect',()=>process.exit(0)).on('error',()=>process.exit(1))" && break
                    sleep 2
                  done
                  sleep 5
                  node -e "require('./dist/database/run-migrations').runPendingMigrations().catch(e => { console.error(e.message); process.exit(1) })"
                '''
                sh 'REGISTERIA_TEST_DB=1 INTEGRATION_DB=1 npx jest integration'
                sh 'npm run test:e2e -- --forceExit'
              }
            }
          }
        }
      }
    }
  }
}
