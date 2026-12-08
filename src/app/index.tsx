
import * as Location from 'expo-location';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';
import { WebView, WebViewMessageEvent } from 'react-native-webview';

import { useDatabase } from '../context/DatabaseContext';
import { calculateDistance } from '../services/distance';
import { LocationConfig } from '../services/locationConfig';
import { notificationManager } from '../services/notifications';
import type { Marker } from '../types';

const INITIAL_LATITUDE = 58.010455;
const INITIAL_LONGITUDE = 56.229443;
const NOTIFICATION_RADIUS = 100;

const html = `
<!DOCTYPE html>
<html>
<head>
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0">
  <link
    rel="stylesheet"
    href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css"
  />
  <style>
    html, body, #map {
      height: 100%;
      width: 100%;
      margin: 0;
      padding: 0;
    }
  </style>
</head>
<body>
  <div id="map"></div>

  <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
  <script>
    const map = L.map('map').setView(
      [${INITIAL_LATITUDE}, ${INITIAL_LONGITUDE}],
      12
    );

    L.tileLayer(
      'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
      {
        attribution: '&copy; OpenStreetMap contributors',
        maxZoom: 19
      }
    ).addTo(map);

    const markersLayer = L.layerGroup().addTo(map);

    let userMarker = null;

    window.updateMarkers = function(markers) {
      markersLayer.clearLayers();

      markers.forEach(function(item) {
        const redPin = L.divIcon({
          className: 'red-map-pin',
          html: '<svg width="32" height="42" viewBox="0 0 32 42" xmlns="http://www.w3.org/2000/svg"><path d="M16 1C7.7 1 1 7.7 1 16c0 11 15 25 15 25s15-14 15-25C31 7.7 24.3 1 16 1Z" fill="#e11d48" stroke="#ffffff" stroke-width="2"/><circle cx="16" cy="16" r="5" fill="#ffffff"/></svg>',
          iconSize: [32, 42],
          iconAnchor: [16, 41],
          popupAnchor: [0, -38]
        });

        const marker = L.marker(
          [item.latitude, item.longitude],
          { icon: redPin }
        ).addTo(markersLayer);

        marker.bindPopup(item.name || 'Место на карте');

        marker.on('click', function() {
          window.ReactNativeWebView.postMessage(
            JSON.stringify({
              type: 'openMarker',
              id: item.id
            })
          );
        });
      });
    };

    window.updateUserLocation = function(latitude, longitude) {
      const position = [latitude, longitude];

      if (userMarker) {
        userMarker.setLatLng(position);
      } else {
        userMarker = L.circleMarker(position, {
          radius: 9,
          color: '#ffffff',
          weight: 3,
          fillColor: '#2563eb',
          fillOpacity: 1
        }).addTo(map);

        userMarker.bindPopup('Моё местоположение');
      }
    };

    map.on('contextmenu', function(event) {
      window.ReactNativeWebView.postMessage(
        JSON.stringify({
          type: 'addMarker',
          latitude: event.latlng.lat,
          longitude: event.latlng.lng
        })
      );
    });

    let pressTimer = null;
    let pressPosition = null;

    map.on('touchstart', function(event) {
      if (!event.latlng) return;

      pressPosition = event.latlng;

      pressTimer = setTimeout(function() {
        if (pressPosition) {
          window.ReactNativeWebView.postMessage(
            JSON.stringify({
              type: 'addMarker',
              latitude: pressPosition.lat,
              longitude: pressPosition.lng
            })
          );
          pressPosition = null;
        }
      }, 650);
    });

    map.on('touchend touchmove', function() {
      if (pressTimer) clearTimeout(pressTimer);
      pressTimer = null;
    });

    map.whenReady(function() {
      window.ReactNativeWebView.postMessage(
        JSON.stringify({ type: 'ready' })
      );
    });
  </script>
</body>
</html>
`;

type UserCoordinates = {
  latitude: number;
  longitude: number;
};

export default function MapScreen() {
  const { getMarkers, addMarker, revision } = useDatabase();

  const webViewRef = useRef<WebView>(null);
  const markersRef = useRef<Marker[]>([]);

  const [markers, setMarkers] = useState<Marker[]>([]);
  const [webReady, setWebReady] = useState(false);
  const [mapError, setMapError] = useState(false);
  const [userLocation, setUserLocation] =
    useState<UserCoordinates | null>(null);
  const [locationStatus, setLocationStatus] = useState('Определение местоположения...');

  markersRef.current = markers;

  // Загружаем метки из SQLite.
  useEffect(() => {
    let cancelled = false;

    getMarkers()
      .then((rows) => {
        if (!cancelled) {
          setMarkers(rows);
        }
      })
      .catch((error) => {
        console.error('Не удалось загрузить маркеры:', error);

        if (!cancelled) {
          Alert.alert(
            'Ошибка базы данных',
            'Не удалось загрузить сохранённые места.'
          );
        }
      });

    return () => {
      cancelled = true;
    };
  }, [getMarkers, revision]);

  // Передаём сохранённые метки на карту.
  useEffect(() => {
    if (!webReady) return;

    const mapMarkers = markers.map((marker) => ({
      id: marker.id,
      latitude: marker.latitude,
      longitude: marker.longitude,
      name: marker.name,
    }));

    webViewRef.current?.injectJavaScript(`
      window.updateMarkers(${JSON.stringify(mapMarkers)});
      true;
    `);
  }, [markers, webReady]);

  // Отображаем текущее местоположение на карте.
  useEffect(() => {
    if (!webReady || !userLocation) return;

    webViewRef.current?.injectJavaScript(`
      window.updateUserLocation(
        ${userLocation.latitude},
        ${userLocation.longitude}
      );
      true;
    `);
  }, [userLocation, webReady]);

  // Получаем GPS-координаты и проверяем расстояние до меток.
  useEffect(() => {
    let cancelled = false;
    let subscription: Location.LocationSubscription | null = null;

    const startLocationTracking = async () => {
      try {
        const servicesEnabled = await Location.hasServicesEnabledAsync();

        if (!servicesEnabled) {
          setLocationStatus('GPS отключён');
          Alert.alert(
            'Геолокация отключена',
            'Включи геолокацию на телефоне, чтобы приложение могло определять твоё местоположение.'
          );
          return;
        }

        const permission = await Location.requestForegroundPermissionsAsync();

        if (permission.status !== 'granted') {
          setLocationStatus('Нет доступа к геолокации');
          Alert.alert(
            'Нет разрешения',
            'Разреши приложению доступ к местоположению в настройках телефона.'
          );
          return;
        }

        let notificationsAllowed = false;

        try {
          notificationsAllowed =
            await notificationManager.requestPermissions();
        } catch (error) {
          console.warn('Не удалось получить разрешение на уведомления:', error);
        }

        subscription = await Location.watchPositionAsync(
          LocationConfig,
          (position) => {
            if (cancelled) return;

            const currentPosition = {
              latitude: position.coords.latitude,
              longitude: position.coords.longitude,
            };

            setUserLocation(currentPosition);
            setLocationStatus('Геолокация активна');

            if (!notificationsAllowed) return;

            const savedMarkers = markersRef.current;

            savedMarkers.forEach((marker) => {
              const distance = calculateDistance(
                currentPosition.latitude,
                currentPosition.longitude,
                marker.latitude,
                marker.longitude
              );

              if (distance <= NOTIFICATION_RADIUS) {
                notificationManager.showNotification(marker).catch((error) => {
                  console.error('Ошибка отправки уведомления:', error);
                });
              } else {
                notificationManager.removeNotification(marker.id).catch((error) => {
                  console.error('Ошибка удаления уведомления:', error);
                });
              }
            });
          }
        );
      } catch (error) {
        console.error('Ошибка отслеживания местоположения:', error);

        if (!cancelled) {
          setLocationStatus('Ошибка определения GPS');
          Alert.alert(
            'Ошибка геолокации',
            'Не удалось получить местоположение телефона.'
          );
        }
      }
    };

    startLocationTracking();

    return () => {
      cancelled = true;
      subscription?.remove();
    };
  }, []);

  const handleMessage = async (event: WebViewMessageEvent) => {
    try {
      const message = JSON.parse(event.nativeEvent.data);

      if (message.type === 'ready') {
        setWebReady(true);
      }

      if (message.type === 'addMarker') {
        try {
          await addMarker(message.latitude, message.longitude);

          Alert.alert(
            'Место добавлено',
            'Нажми на метку, чтобы изменить название или удалить место.'
          );
        } catch {
          Alert.alert(
            'Ошибка',
            'Не удалось сохранить место. Попробуй ещё раз.'
          );
        }
      }

      if (message.type === 'openMarker') {
        const marker = markersRef.current.find(
          (item) => item.id === message.id
        );

        if (marker) {
          router.push({
            pathname: '/marker/[id]',
            params: {
              id: String(marker.id),
              latitude: String(marker.latitude),
              longitude: String(marker.longitude),
            },
          });
        }
      }
    } catch (error) {
      console.error('Ошибка обработки сообщения карты:', error);
    }
  };

  return (
    <View style={styles.container}>
      <WebView
        ref={webViewRef}
        source={{ html }}
        style={styles.map}
        originWhitelist={['*']}
        javaScriptEnabled
        domStorageEnabled
        onMessage={handleMessage}
        onError={() => setMapError(true)}
        onHttpError={() => setMapError(true)}
      />

      <View style={styles.header}>
        <Text style={styles.title}>Моя карта мест</Text>

        <Text style={styles.hint}>
          Нажми и удерживай место на карте, чтобы добавить метку
        </Text>

        <Text style={styles.count}>
          Добавлено мест: {markers.length}
        </Text>

        <Text style={styles.locationStatus}>
          {locationStatus}
        </Text>
      </View>

      {mapError && (
        <View style={styles.error}>
          <Text style={styles.errorText}>
            Не удалось загрузить карту. Проверь подключение к интернету.
          </Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#eeeeee',
  },
  map: {
    flex: 1,
  },
  header: {
    position: 'absolute',
    top: 50,
    left: 16,
    right: 16,
    padding: 16,
    borderRadius: 14,
    backgroundColor: 'rgba(255,255,255,0.96)',
    elevation: 4,
  },
  title: {
    fontSize: 21,
    fontWeight: 'bold',
    marginBottom: 6,
  },
  hint: {
    fontSize: 14,
    color: '#555555',
  },
  count: {
    marginTop: 8,
    fontWeight: '600',
  },
  locationStatus: {
    marginTop: 6,
    fontSize: 13,
    color: '#2563eb',
  },
  error: {
    position: 'absolute',
    bottom: 20,
    left: 16,
    right: 16,
    padding: 12,
    backgroundColor: '#ffffff',
    borderRadius: 10,
  },
  errorText: {
    color: '#b00020',
  },
});
