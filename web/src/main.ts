import { installOperationTrace } from './operationTrace'
import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from './App.vue'
import './styles.css'
import { mountOverlayHost } from './overlayHost'

installOperationTrace()
createApp(App).use(createPinia()).mount('#app')
mountOverlayHost()
