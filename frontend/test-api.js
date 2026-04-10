import axios from 'axios';

async function test() {
  try {
    const loginRes = await axios.post('http://localhost:3000/api/auth/login', {
      username: 'admin',
      password: 'password123'
    });
    const token = loginRes.data.data.token;
    
    const plRes = await axios.get('http://localhost:3000/api/product-lines', {
      headers: { Authorization: 'Bearer ' + token }
    });
    const plId = plRes.data.data[0].id;
    
    const featuresRes = await axios.get('http://localhost:3000/api/features?productLineId=' + plId, {
      headers: { Authorization: 'Bearer ' + token }
    });
    const features = featuresRes.data.data;
    
    console.log('Roots:', features.map(f => ({ id: f.id, name: f.name, parentId: f.parentId })));
    
    if (features.length >= 2) {
      const node1 = features[0];
      const node2 = features[1];
      console.log('Moving node2 (', node2.name, ') under node1 (', node1.name, ')');
      
      const updateRes = await axios.put('http://localhost:3000/api/features/' + node2.id, {
        parentId: node1.id
      }, {
        headers: { Authorization: 'Bearer ' + token }
      });
      
      console.log('Update success:', updateRes.data.success, updateRes.data.data.parentId);
      
      const featuresRes2 = await axios.get('http://localhost:3000/api/features?productLineId=' + plId, {
        headers: { Authorization: 'Bearer ' + token }
      });
      const features2 = featuresRes2.data.data;
      console.log('New Roots:', features2.map(f => ({ id: f.id, name: f.name, parentId: f.parentId })));
      
      const node1Updated = features2.find(f => f.id === node1.id);
      console.log('Node1 children:', node1Updated.children.map(c => ({ id: c.id, name: c.name, parentId: c.parentId })));
    }
  } catch (err) {
    console.error('Error:', err.response ? err.response.data : err.message);
  }
}

test();
