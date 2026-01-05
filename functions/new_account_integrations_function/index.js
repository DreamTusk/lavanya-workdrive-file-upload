const catalyst = require('zcatalyst-sdk-node');
const https = require('https');
const http = require('http');

module.exports = (req, res) => {
	const url = req.url;
	
	if (url === '/creator-to-creator' && req.method === 'POST') {
		let body = '';

		req.on('data', chunk => {
			body += chunk.toString();
		});

		req.on('end', async () => {
			try {
				console.log(`[creator-to-creator] Raw request body: ${body}`);
				const {
					source,
					destination,
					upload_file_name,
					creator_access_token,
					is_production = false
				} = JSON.parse(body);

				console.log(`[creator-to-creator] Parsed destination record_id: ${destination.record_id} (type: ${typeof destination.record_id})`);
				console.log(`[creator-to-creator] is_production flag: ${is_production}`);

				// Handle both source and destination record_id precision
				if (typeof source.record_id === 'number') {
					source.record_id = source.record_id.toString();
					console.log(`[creator-to-creator] Converted source record_id to string: ${source.record_id}`);
				}
				if (typeof destination.record_id === 'number') {
					destination.record_id = destination.record_id.toString();
					console.log(`[creator-to-creator] Converted destination record_id to string: ${destination.record_id}`);
				}

				// Validate required fields
				if (!source || !destination || !creator_access_token) {
					res.writeHead(400, { 'Content-Type': 'application/json' });
					res.write(JSON.stringify({
						success: false,
						error: 'Missing required fields: source, destination, creator_access_token'
					}));
					res.end();
					return;
				}

				// Download from source Creator app
				console.log(`[creator-to-creator] About to download from source...`);
				const fileData = await downloadFromCreator({
					app_name: source.app_name,
					report_name: source.report_name,
					record_id: source.record_id,
					field_name: source.field_name,
					creator_access_token,
					is_production
				});

				// Upload to destination Creator app
				console.log(`[creator-to-creator] About to call uploadToCreator with record_id: ${destination.record_id}`);
				const uploadResult = await uploadToCreator({
					app_name: destination.app_name,
					report_name: destination.report_name,
					record_id: destination.record_id,
					field_name: destination.field_name,
					file_data: fileData.buffer,
					file_name: upload_file_name || fileData.filename,
					creator_access_token,
					is_production
				});
				console.log(`[creator-to-creator] uploadToCreator returned:`, uploadResult);

				res.writeHead(200, { 'Content-Type': 'application/json' });
				res.write(JSON.stringify({
					success: true,
					message: 'File transferred successfully',
					source: {
						app_name: source.app_name,
						report_name: source.report_name,
						record_id: source.record_id,
						field_name: source.field_name,
						filename: fileData.filename
					},
					destination: {
						app_name: destination.app_name,
						report_name: destination.report_name,
						record_id: destination.record_id,
						field_name: destination.field_name,
						filename: upload_file_name || fileData.filename
					},
					upload_result: uploadResult
				}));
				res.end();
			} catch (error) {
				console.error(`[creator-to-creator] Error: ${error.message}`);
				res.writeHead(500, { 'Content-Type': 'application/json' });
				res.write(JSON.stringify({
					success: false,
					error: error.message,
					details: error.response || null
				}));
				res.end();
			}
		});
	} else if (url === '/upload-to-workdrive' && req.method === 'POST') {
		let body = '';

		req.on('data', chunk => {
			body += chunk.toString();
		});

		req.on('end', async () => {
			try {
				const {
					app_name,
					report_name,
					record_id,
					field_name,
					file_name,
					workdrive_token,
					workdrive_folder_id,
					creator_access_token,
					is_production = false
				} = JSON.parse(body);

				// Validate required fields
				if (!app_name || !report_name || !record_id || !field_name || !workdrive_token || !workdrive_folder_id || !creator_access_token) {
					res.writeHead(400, { 'Content-Type': 'application/json' });
					res.write(JSON.stringify({
						success: false,
						error: 'Missing required fields'
					}));
					res.end();
					return;
				}

				// Download from Creator
				const fileData = await downloadFromCreator({
					app_name,
					report_name,
					record_id,
					field_name,
					creator_access_token,
					is_production
				});

				// Upload to WorkDrive
				const result = await uploadToWorkDrive({
					file_data: fileData.buffer,
					file_name: file_name || fileData.filename,
					workdrive_token,
					workdrive_folder_id
				});

				res.writeHead(200, { 'Content-Type': 'application/json' });
				res.write(JSON.stringify({
					success: true,
					message: 'File uploaded to WorkDrive successfully',
					result: result
				}));
				res.end();
			} catch (error) {
				console.error('Error in upload-to-workdrive:', error.message);
				res.writeHead(500, { 'Content-Type': 'application/json' });
				res.write(JSON.stringify({
					success: false,
					error: error.message,
					details: error.response || null
				}));
				res.end();
			}
		});
	} else {
		res.writeHead(200, { 'Content-Type': 'text/html' });
		res.write('<h1>New Account Integrations Function</h1><p>Available endpoints:</p><ul><li>POST /creator-to-creator</li><li>POST /upload-to-workdrive</li></ul>');
		res.end();
	}
};

async function downloadFromCreator({ app_name, report_name, record_id, field_name, creator_access_token, is_production = false }) {
	return new Promise((resolve, reject) => {
		// Determine the appropriate hostname based on is_production flag
		const hostname = is_production ? 'creator.zoho.com' : 'creator.zoho.com.au';
		
		const options = {
			hostname: hostname,
			port: 443,
			path: `/api/v2.1/${app_name}/report/${report_name}/${record_id}/${field_name}/download`,
			method: 'GET',
			headers: {
				'Authorization': `Zoho-oauthtoken ${creator_access_token}`
			}
		};

		const req = https.request(options, (response) => {
			const chunks = [];

			response.on('data', chunk => {
				chunks.push(chunk);
			});

			response.on('end', () => {
				if (response.statusCode === 200) {
					const buffer = Buffer.concat(chunks);
					const contentDisposition = response.headers['content-disposition'];
					let filename = 'downloaded_file';

					if (contentDisposition) {
						const match = contentDisposition.match(/filename="?([^"]+)"?/);
						if (match) {
							filename = match[1];
						}
					}

					resolve({ buffer, filename });
				} else {
					let data = '';
					chunks.forEach(chunk => {
						data += chunk.toString();
					});

					reject(new Error(`Failed to download file: ${response.statusCode} - ${data}`));
				}
			});
		});

		req.on('error', (error) => {
			reject(error);
		});

		req.end();
	});
}

async function uploadToWorkDrive({ file_data, file_name, workdrive_token, workdrive_folder_id }) {
	return new Promise((resolve, reject) => {
		const boundary = '----WebKitFormBoundary' + Math.random().toString(36).substring(2);

		// Build multipart form data
		const header = Buffer.from(
			`--${boundary}\r\n` +
			`Content-Disposition: form-data; name="content"; filename="${file_name}"\r\n` +
			`Content-Type: application/octet-stream\r\n\r\n`,
			'utf-8'
		);

		const footer = Buffer.from(`\r\n--${boundary}--\r\n`, 'utf-8');
		const body = Buffer.concat([header, file_data, footer]);

		const options = {
			hostname: 'www.zohoapis.com.au',
			port: 443,
			path: `/workdrive/api/v1/upload?filename=${encodeURIComponent(file_name)}&parent_id=${workdrive_folder_id}&override-name-exist=true`,
			method: 'POST',
			headers: {
				'Authorization': `Zoho-oauthtoken ${workdrive_token}`,
				'Content-Type': `multipart/form-data; boundary=${boundary}`,
				'Content-Length': body.length
			}
		};

		const req = https.request(options, (response) => {
			let data = '';

			response.on('data', chunk => {
				data += chunk.toString();
			});

			response.on('end', () => {
				if (response.statusCode === 200 || response.statusCode === 201) {
					try {
						const result = JSON.parse(data);
						resolve(result);
					} catch (parseError) {
						resolve({ status: 'success', message: 'File uploaded successfully', raw_response: data });
					}
				} else {
					reject(new Error(`WorkDrive upload failed: ${response.statusCode} - ${data}`));
				}
			});
		});

		req.on('error', (error) => {
			reject(error);
		});

		req.write(body);
		req.end();
	});
}

async function uploadToCreator({ app_name, report_name, record_id, field_name, file_data, file_name, creator_access_token, is_production = false }) {
	return new Promise((resolve, reject) => {
		// Store original record_id to prevent any modifications
		const originalRecordId = record_id;
		console.log(`[uploadToCreator] Starting upload for record_id: ${originalRecordId}`);

		const boundary = '----WebKitFormBoundary' + Math.random().toString(36).substring(2);

		// Determine content type based on file extension for image fields
		let contentType = 'application/octet-stream';
		const fileExtension = file_name.toLowerCase().split('.').pop();

		if (fileExtension === 'jpg' || fileExtension === 'jpeg') {
			contentType = 'image/jpeg';
		} else if (fileExtension === 'png') {
			contentType = 'image/png';
		} else if (fileExtension === 'gif') {
			contentType = 'image/gif';
		} else if (fileExtension === 'webp') {
			contentType = 'image/webp';
		}

		// Build multipart form data with the file for upload endpoint
		const header = Buffer.from(
			`--${boundary}\r\n` +
			`Content-Disposition: form-data; name="file"; filename="${file_name}"\r\n` +
			`Content-Type: ${contentType}\r\n\r\n`,
			'utf-8'
		);

		const footer = Buffer.from(`\r\n--${boundary}--\r\n`, 'utf-8');
		const body = Buffer.concat([header, file_data, footer]);

		// Determine the appropriate hostname based on is_production flag
		const hostname = is_production ? 'creator.zoho.com' : 'creator.zoho.com.au';

		const options = {
			hostname: hostname,
			port: 443,
			path: `/api/v2.1/${app_name}/report/${report_name}/${originalRecordId}/${field_name}/upload`,
			method: 'POST',
			headers: {
				'Authorization': `Zoho-oauthtoken ${creator_access_token}`,
				'Content-Type': `multipart/form-data; boundary=${boundary}`,
				'Content-Length': body.length
			}
		};

		console.log(`[uploadToCreator] Making request to: https://${hostname}${options.path}`);

		const req = https.request(options, (response) => {
			let data = '';

			response.on('data', chunk => {
				data += chunk.toString();
			});

			response.on('end', () => {
				console.log(`[uploadToCreator] Response status: ${response.statusCode}`);
				console.log(`[uploadToCreator] Response body: ${data}`);

				if (response.statusCode === 200) {
					try {
						const result = JSON.parse(data);
						console.log(`[uploadToCreator] Parsed response:`, result);
						resolve(result);
					} catch (parseError) {
						console.log(`[uploadToCreator] Could not parse JSON, returning raw response`);
						resolve({ status: 'success', message: 'File uploaded successfully', raw_response: data });
					}
				} else {
					reject(new Error(`Creator upload failed: ${response.statusCode} - ${data}`));
				}
			});
		});

		req.on('error', (error) => {
			console.error(`[uploadToCreator] Request error:`, error);
			reject(error);
		});

		req.write(body);
		req.end();
	});
}